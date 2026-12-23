import io
from xml.sax.saxutils import escape
from typing import Any

from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


def export_markdown(title: str, doc_names: list[str], messages: list[dict[str, Any]]) -> str:
    lines = [
        f"# {title}",
        "",
        f"**Sources:** {', '.join(doc_names) if doc_names else 'None'}",
        "",
        "---",
        "",
    ]
    for m in messages:
        role = "You" if m["role"] == "user" else "PDF Chatbot (RAG)"
        lines.append(f"### {role}")
        lines.append("")
        lines.append(m["content"])
        if m.get("citations"):
            lines.append("")
            lines.append("**Citations:**")
            for c in m["citations"]:
                lines.append(f"- [{c['citation_num']}] {c['document_name']} — Page {c['page_number']}")
        lines.append("")
    return "\n".join(lines)


def export_txt(title: str, doc_names: list[str], messages: list[dict[str, Any]]) -> str:
    lines = [title, "=" * len(title), f"Sources: {', '.join(doc_names) if doc_names else 'None'}", ""]
    for m in messages:
        role = "USER" if m["role"] == "user" else "ASSISTANT"
        lines.append(f"[{role}]")
        lines.append(m["content"])
        if m.get("citations"):
            for c in m["citations"]:
                lines.append(f"  [{c['citation_num']}] {c['document_name']} (p.{c['page_number']})")
        lines.append("")
    return "\n".join(lines)


def export_pdf(title: str, doc_names: list[str], messages: list[dict[str, Any]]) -> bytes:
    buf = io.BytesIO()
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("ExpTitle", parent=styles["Title"], fontSize=18, textColor="#1C1C1E", spaceAfter=6)
    meta_st = ParagraphStyle("ExpMeta", parent=styles["Normal"], fontSize=9.5, textColor="#636366", spaceAfter=14)
    role_user = ParagraphStyle("RoleU", parent=styles["Heading3"], fontSize=11, textColor="#007AFF", spaceBefore=10, spaceAfter=3)
    role_ai = ParagraphStyle("RoleA", parent=styles["Heading3"], fontSize=11, textColor="#1C1C1E", spaceBefore=10, spaceAfter=3)
    body_st = ParagraphStyle("ExpBody", parent=styles["Normal"], fontSize=9.5, leading=14, textColor="#1C1C1E", spaceAfter=4)
    cit_st = ParagraphStyle("ExpCit", parent=styles["Normal"], fontSize=8.5, leading=12, textColor="#636366", leftIndent=12)

    story: list[Any] = [
        Paragraph(escape(title), title_st),
        Paragraph(escape("Sources: " + (", ".join(doc_names) if doc_names else "None")), meta_st),
    ]
    for m in messages:
        if m["role"] == "user":
            story.append(Paragraph("You", role_user))
        else:
            story.append(Paragraph("PDF Chatbot (RAG)", role_ai))
        for line in m["content"].split("\n"):
            if line.strip():
                story.append(Paragraph(escape(line.strip()), body_st))
        if m.get("citations"):
            for c in m["citations"]:
                story.append(Paragraph(escape(f"[{c['citation_num']}] {c['document_name']} — Page {c['page_number']}"), cit_st))
        story.append(Spacer(1, 0.08 * inch))

    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.7 * inch, rightMargin=0.7 * inch, topMargin=0.7 * inch, bottomMargin=0.7 * inch)
    doc.build(story)
    return buf.getvalue()
