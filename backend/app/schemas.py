from __future__ import annotations

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

class RegisterInput(BaseModel):
    first_name: str = Field(min_length=1, max_length=60)
    last_name: str = Field(min_length=1, max_length=60)
    date_of_birth: date
    gender: Literal["male", "female"]
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)

    @field_validator("first_name", "last_name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Name fields cannot be blank")
        return value

    @field_validator("date_of_birth")
    @classmethod
    def validate_date_of_birth(cls, value: date) -> date:
        if value > date.today():
            raise ValueError("Date of birth cannot be in the future")
        return value

    @model_validator(mode="after")
    def validate_full_name_length(self) -> RegisterInput:
        if len(f"{self.first_name} {self.last_name}") > 120:
            raise ValueError("The combined name must be at most 120 characters")
        return self


class LoginInput(BaseModel):
    email: EmailStr
    password: str


class CourseInput(BaseModel):
    code: str = Field(min_length=1, max_length=30)
    title: str = Field(min_length=1, max_length=160)
    color: str = "#2e7966"


class StudentProfileInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    gender: Literal["male", "female"] | None = None
    father_name: str = Field(default="", max_length=120)
    mother_name: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=40)
    location: str = Field(default="", max_length=160)
    education_level: str = Field(default="", max_length=40)
    school_name: str = Field(default="", max_length=160)
    school_qualification: str = Field(default="", max_length=120)
    school_start_year: int | None = Field(default=None, ge=1900, le=2200)
    school_passout_year: int | None = Field(default=None, ge=1900, le=2200)
    college_name: str = Field(default="", max_length=160)
    college_program: str = Field(default="", max_length=120)
    college_start_year: int | None = Field(default=None, ge=1900, le=2200)
    college_passout_year: int | None = Field(default=None, ge=1900, le=2200)
    institution: str = Field(default="", max_length=160)
    university_department: str = Field(default="", max_length=160)
    field_of_study: str = Field(default="", max_length=120)
    university_start_year: int | None = Field(default=None, ge=1900, le=2200)
    current_year: str = Field(default="", max_length=80)
    expected_graduation_year: int | None = Field(default=None, ge=1900, le=2200)


class TaskInput(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    due_date: datetime
    course_id: int | None = None
    status: str = "TODO"
    priority: str = "MEDIUM"


class TaskUpdate(BaseModel):
    status: str | None = None
    title: str | None = None


class ClassRoutineDayInput(BaseModel):
    weekday: int = Field(ge=0, le=6)
    start_time: time
    end_time: time
    location: str = Field(default="", max_length=120)

    @field_validator("location")
    @classmethod
    def strip_location(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_time_range(self) -> ClassRoutineInput:
        if self.end_time <= self.start_time:
            raise ValueError("Class end time must be after its start time")
        return self


class ClassRoutineInput(ClassRoutineDayInput):
    course_id: int


class ClassRoutineBatchInput(BaseModel):
    course_id: int
    entries: list[ClassRoutineDayInput] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def validate_unique_weekdays(self) -> ClassRoutineBatchInput:
        weekdays = [entry.weekday for entry in self.entries]
        if len(weekdays) != len(set(weekdays)):
            raise ValueError("Each weekday can only be selected once")
        return self


class ChatInput(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    session_id: int | None = None


class ChatTurnInput(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)


class GeneralChatInput(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    course_id: int | None = None
    session_id: int | None = None
    document_ids: list[int] | None = None
    history: list[ChatTurnInput] = Field(default_factory=list, max_length=12)
    attachment_name: str | None = Field(default=None, max_length=255)
    attachment_text: str | None = Field(default=None, min_length=1, max_length=20000)
    attachment_truncated: bool = False


class GeneralChatSessionInput(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    course_id: int | None = None


class StudyInput(BaseModel):
    minutes: int = Field(gt=0, le=1440)
    course_id: int | None = None


class StudySourcesInput(BaseModel):
    document_ids: list[int] | None = None


class QuizSubmission(BaseModel):
    answers: list[int]


class PlanInput(BaseModel):
    course_id: int
    exam_date: date
    hours_per_day: float = Field(gt=0, le=8)


class Model(BaseModel):
    model_config = ConfigDict(from_attributes=True)


