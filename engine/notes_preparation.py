"""Validated preparation for an individual meeting."""
from pydantic import BaseModel, ConfigDict, Field


class MeetingContext(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project: str = Field(default="", max_length=200)
    background: str = Field(default="", max_length=4000)
    agenda: str = Field(default="", max_length=2000)
    vocabulary: str = Field(default="", max_length=2000)
