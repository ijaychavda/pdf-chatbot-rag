"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BrainCircuit, CheckCircle2, Clock, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { useToast } from "@/components/providers";
import { SegmentedControl } from "@/components/ui/primitives";
import { apiFetch } from "@/lib/api";
import type { PdfDocument, QuizAttempt, QuizSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

function ScoreRing({ pct }: { pct: number }) {
  const size = 148;
  const stroke = 12;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;
  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--bg-secondary)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={pct >= 70 ? "var(--accent)" : "var(--warning)"}
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute text-center">
        <p className="text-[32px] font-bold tracking-tight tabular-nums leading-none">{pct}%</p>
        <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">Score</p>
      </div>
    </div>
  );
}

function QuizInner() {
  const params = useSearchParams();
  const { toast } = useToast();

  const [docs, setDocs] = useState<PdfDocument[]>([]);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [latestAttempt, setLatestAttempt] = useState<QuizAttempt | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<QuizSummary | null>(null);

  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [checked, setChecked] = useState<boolean>(false);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [startTs, setStartTs] = useState<number>(Date.now());

  const [selectedDocId, setSelectedDocId] = useState("all");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("mixed");
  const [quizType, setQuizType] = useState<"mcq" | "tf" | "mixed">("mcq");
  const [count, setCount] = useState(6);
  const [creating, setCreating] = useState(false);

  const loadQuiz = useCallback(async (quizId: string) => {
    try {
      const res = await apiFetch<{ quiz: QuizSummary }>(`/api/v1/quiz/${quizId}`);
      setActiveQuiz(res.quiz);
      setQIdx(0);
      setAnswers({});
      setChecked(false);
      setSecondsLeft(res.quiz.time_limit_sec || 600);
      setStartTs(Date.now());
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }, [toast]);

  const loadInitial = useCallback(async () => {
    try {
      const [dRes, qRes, aRes] = await Promise.all([
        apiFetch<{ documents: PdfDocument[] }>("/api/v1/documents?status=ready"),
        apiFetch<{ quizzes: QuizSummary[] }>("/api/v1/quiz"),
        apiFetch<{ attempts: QuizAttempt[] }>("/api/v1/quiz/attempts/list"),
      ]);
      setDocs(dRes.documents);
      setQuizzes(qRes.quizzes);
      if (aRes.attempts[0]) setLatestAttempt(aRes.attempts[0]);

      const reqQuiz = params.get("quizId");
      if (reqQuiz) {
        await loadQuiz(reqQuiz);
      } else if (qRes.quizzes[0]) {
        await loadQuiz(qRes.quizzes[0].id);
      }
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }, [params, loadQuiz, toast]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (!activeQuiz) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [activeQuiz]);

  const handleGenerate = async () => {
    setCreating(true);
    try {
      const docIds = selectedDocId === "all" ? docs.map((d) => d.id) : [selectedDocId];
      const res = await apiFetch<{ quiz: QuizSummary }>("/api/v1/quiz/generate", {
        method: "POST",
        body: JSON.stringify({ document_ids: docIds, count, difficulty, quiz_type: quizType }),
      });
      setQuizzes((p) => [res.quiz, ...p]);
      await loadQuiz(res.quiz.id);
      toast(`Quiz ready (${res.quiz.question_count} questions)`, "success");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setCreating(false);
    }
  };

  const handleSubmit = async () => {
    if (!activeQuiz) return;
    try {
      const elapsed = Math.max(1, Math.round((Date.now() - startTs) / 1000));
      const res = await apiFetch<{ attempt: QuizAttempt }>(`/api/v1/quiz/${activeQuiz.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ answers, time_taken_sec: elapsed }),
      });
      setLatestAttempt(res.attempt);
      toast(`Scored ${res.attempt.score_pct}%!`, res.attempt.passed ? "success" : "info");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  const handleRetakeWrong = async () => {
    if (!latestAttempt) return;
    try {
      const res = await apiFetch<{ quiz: QuizSummary }>(`/api/v1/quiz/attempts/${latestAttempt.id}/retake-wrong`, {
        method: "POST",
      });
      setActiveQuiz(res.quiz);
      setQIdx(0);
      setAnswers({});
      setChecked(false);
      toast("Loaded missed questions!", "success");
    } catch (err) {
      toast((err as Error).message, "info");
    }
  };

  const currentQ = activeQuiz?.questions?.[qIdx];
  const chosenIdx = currentQ ? answers[currentQ.id] : undefined;
  const totalQs = activeQuiz?.questions?.length || 1;
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-7 lg:px-8 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] sm:text-[36px] font-bold tracking-[-0.03em] leading-tight">
            Interactive Quiz &amp; Results
          </h1>
          <p className="mt-0.5 text-[14px] text-[var(--text-secondary)]">
            Grounded MCQs &amp; True/False questions with instant PDF page citations and score breakdown.
          </p>
        </div>
      </div>

      {/* Quick Generator Bar */}
      <div className="ios-card flex flex-wrap items-center gap-2.5 p-3.5">
        <select value={selectedDocId} onChange={(e) => setSelectedDocId(e.target.value)} className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none">
          <option value="all">Source: All PDFs</option>
          {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
        </select>
        <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none">
          {[5, 6, 10, 15, 20].map((n) => <option key={n} value={n}>{n} Questions</option>)}
        </select>
        <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)} className="rounded-full bg-[var(--bg-secondary)] px-3 py-1.5 text-[12.5px] font-semibold outline-none">
          <option value="mixed">Mixed</option>
          <option value="easy">Easy</option>
          <option value="hard">Hard</option>
        </select>
        <SegmentedControl
          layoutId="quiz-type-seg"
          value={quizType}
          onChange={setQuizType}
          options={[
            { value: "mcq", label: "MCQ" },
            { value: "tf", label: "True/False" },
            { value: "mixed", label: "Mixed" },
          ]}
        />
        <button
          disabled={creating || docs.length === 0}
          onClick={handleGenerate}
          className="ios-btn-primary ml-auto inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px]"
        >
          {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          New Quiz
        </button>
      </div>

      {/* Exact Canva Deck 1 Slide 7 Split Layout: Live Quiz (Left) | Quiz Results Ring (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Live Quiz Card */}
        <div className="lg:col-span-6 ios-card p-6 flex flex-col justify-between space-y-5">
          {!currentQ || !activeQuiz ? (
            <div className="py-16 text-center space-y-2">
              <BrainCircuit className="mx-auto h-10 w-10 text-[var(--accent)]" />
              <p className="font-semibold">Click New Quiz to start practicing</p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      Live Quiz
                    </p>
                    <h2 className="text-[18px] font-bold tracking-tight tabular-nums">
                      Question {qIdx + 1} of {totalQs}
                    </h2>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-secondary)] px-3 py-1 text-[12.5px] font-semibold tabular-nums">
                    <Clock className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    {mm}:{ss}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                    style={{ width: `${Math.round(((qIdx + 1) / totalQs) * 100)}%` }}
                  />
                </div>

                <p className="pt-2 text-[17px] font-semibold leading-snug tracking-tight">
                  {currentQ.prompt}
                </p>

                <div className="space-y-2.5 pt-1">
                  {currentQ.options.map((opt, idx) => {
                    const selected = chosenIdx === idx;
                    const letter = String.fromCharCode(65 + idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setAnswers((p) => ({ ...p, [currentQ.id]: idx }));
                          setChecked(true);
                        }}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-[13.5px] font-medium transition border",
                          selected
                            ? "bg-[var(--accent)] text-white border-transparent shadow-[0_4px_12px_rgba(0,122,255,0.25)]"
                            : "bg-[var(--bg-secondary)] text-[var(--text-primary)] border-transparent hover:border-[var(--accent)]/40",
                        )}
                      >
                        <span className={cn("font-bold", selected ? "text-white" : "text-[var(--text-tertiary)]")}>
                          {letter}
                        </span>
                        <span className="flex-1 leading-snug">{opt}</span>
                      </button>
                    );
                  })}
                </div>

                {checked && chosenIdx !== undefined && (
                  <div
                    className={cn(
                      "rounded-2xl px-4 py-3 text-[13px] leading-relaxed",
                      chosenIdx === currentQ.correct_index
                        ? "bg-[var(--success-soft)] text-[var(--text-primary)]"
                        : "bg-[var(--danger-soft)] text-[var(--text-primary)]",
                    )}
                  >
                    <p className={cn("font-semibold", chosenIdx === currentQ.correct_index ? "text-[var(--success)]" : "text-[var(--danger)]")}>
                      {chosenIdx === currentQ.correct_index ? "Correct!" : "Review source"}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">{currentQ.explanation}</p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  disabled={qIdx === 0}
                  onClick={() => { setQIdx((i) => Math.max(0, i - 1)); setChecked(false); }}
                  className="ios-btn-secondary rounded-full px-4 py-2 text-[13px] disabled:opacity-40"
                >
                  Previous
                </button>
                {qIdx + 1 < totalQs ? (
                  <button
                    onClick={() => { setQIdx((i) => i + 1); setChecked(false); }}
                    className="ios-btn-primary rounded-full px-6 py-2 text-[13px]"
                  >
                    Next question
                  </button>
                ) : (
                  <button
                    onClick={handleSubmit}
                    className="ios-btn-primary inline-flex items-center gap-1.5 rounded-full px-6 py-2 text-[13px]"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Submit Quiz
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Quiz Results Card (EXACT Canva Deck 1 Slide 7 Right Pane!) */}
        <div className="lg:col-span-6 ios-card p-6 flex flex-col justify-between space-y-5">
          {!latestAttempt ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-[16px] font-semibold">Your score ring appears here</p>
              <p className="text-[13px] text-[var(--text-secondary)]">Complete and submit a quiz to view page-wise accuracy.</p>
            </div>
          ) : (
            <>
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                  Results
                </p>
                <h2 className="text-[20px] font-bold tracking-tight">Quiz Results</h2>

                <div className="mt-5 flex flex-col sm:flex-row items-center gap-6">
                  <ScoreRing pct={latestAttempt.score_pct} />
                  <div className="space-y-1.5 text-center sm:text-left">
                    <span
                      className={cn(
                        "inline-block rounded-full px-3 py-0.5 text-[12px] font-semibold",
                        latestAttempt.passed ? "bg-[var(--success)] text-white" : "bg-[var(--warning-soft)] text-[var(--warning)]",
                      )}
                    >
                      {latestAttempt.passed ? "Passed" : "Needs Review"}
                    </span>
                    <p className="text-[14px] font-semibold tabular-nums">
                      {latestAttempt.correct_count} of {latestAttempt.total_count} correct · Pass mark 70%
                    </p>
                    <p className="text-[12.5px] text-[var(--text-tertiary)] tabular-nums">
                      Time taken: {Math.floor(latestAttempt.time_taken_sec / 60)}m {latestAttempt.time_taken_sec % 60}s
                    </p>
                  </div>
                </div>

                {/* Accuracy by page horizontal blue bars */}
                <div className="mt-6 space-y-3">
                  <h3 className="text-[13.5px] font-bold">Accuracy by page</h3>
                  {(latestAttempt.page_breakdown || []).map((b) => (
                    <div key={b.label} className="flex items-center gap-3 text-[12.5px]">
                      <span className="w-16 shrink-0 text-[var(--text-secondary)]">{b.label}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--bg-secondary)]">
                        <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${b.accuracy_pct}%` }} />
                      </div>
                      <span className="w-10 shrink-0 text-right font-bold tabular-nums">{b.accuracy_pct}%</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button
                  onClick={handleRetakeWrong}
                  className="ios-btn-primary inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retake Wrong Questions
                </button>
                <button
                  onClick={async () => {
                    await apiFetch("/api/v1/saved", {
                      method: "POST",
                      body: JSON.stringify({
                        title: `Quiz Summary — ${latestAttempt.quiz_title}`,
                        content: `Scored **${latestAttempt.score_pct}%** (${latestAttempt.correct_count}/${latestAttempt.total_count} correct).`,
                        tags: ["Quiz"],
                      }),
                    });
                    toast("Saved quiz summary to Bookmarks", "success");
                  }}
                  className="ios-btn-secondary rounded-full px-4 py-2.5 text-[13px] font-semibold"
                >
                  Save Mistakes
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Saved Quizzes Quick Selector */}
      {quizzes.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {quizzes.map((q) => (
            <button
              key={q.id}
              onClick={() => loadQuiz(q.id)}
              className={cn(
                "shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold border transition",
                activeQuiz?.id === q.id ? "bg-[var(--accent)] text-white border-transparent" : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--separator)]",
              )}
            >
              {q.title} {q.latest_score != null ? `· ${q.latest_score}%` : ""}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function QuizPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[var(--text-tertiary)]">Loading Quiz...</div>}>
      <QuizInner />
    </Suspense>
  );
}
