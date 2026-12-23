from typing import Any, Literal
from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=200)
    password: str = Field(min_length=8, max_length=128)
    remember: bool = True


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=1, max_length=128)
    remember: bool = True


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10)
    new_password: str = Field(min_length=8, max_length=128)


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=100)
    preferences: dict[str, Any] | None = None


class CollectionCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    color: str = "#007AFF"
    icon: str = "folder"


class CollectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    color: str | None = None
    icon: str | None = None


class DocumentUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    collection_id: str | None = None
    clear_collection: bool = False
    tags: list[str] | None = None


class ConversationCreateRequest(BaseModel):
    title: str | None = None
    scope_mode: Literal["selected", "collection", "all"] = "selected"
    collection_id: str | None = None
    document_ids: list[str] = Field(default_factory=list)


class ConversationUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    is_pinned: bool | None = None
    is_archived: bool | None = None
    scope_mode: Literal["selected", "collection", "all"] | None = None
    collection_id: str | None = None
    document_ids: list[str] | None = None


class ChatMessageRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    mode: Literal["auto", "summarize", "compare", "quotes", "bullets"] = "auto"


class FeedbackRequest(BaseModel):
    feedback: Literal[-1, 0, 1]


class SavedNoteCreateRequest(BaseModel):
    message_id: str | None = None
    title: str = Field(min_length=1, max_length=180)
    content: str = Field(min_length=1, max_length=20000)
    citations: list[dict[str, Any]] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)


class ExportRequest(BaseModel):
    format: Literal["md", "txt", "pdf"] = "md"


class BatchActionRequest(BaseModel):
    document_ids: list[str] = Field(min_length=1)
    collection_id: str | None = None
