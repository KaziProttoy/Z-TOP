from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import create_engine, func, inspect, select, update
from sqlalchemy.orm import Session, load_only, selectinload, sessionmaker
ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env", override=False)

from .services import ai, storage
from .services.documents import (
    DOCUMENT_CONTENT_TYPES,
    IMAGE_EXTENSIONS,
    SUPPORTED_DOCUMENT_EXTENSIONS,
    _chunks,
    _extract,
)
from .services.planner import extract_deadlines, split_topics

UPLOAD_DIR = ROOT / "uploads"
PROFILE_PHOTO_DIR = ROOT / "profile_photos"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_CHAT_ATTACHMENT_CHARS = 20000
STUDY_SET_ITEM_COUNT = 10
STUDY_SUMMARY_CHUNK_CHARS = 24000
STUDY_VARIATION_STYLES = {
    "flashcards": (
        "Use more application questions that connect a concept to a brief, source-supported situation.",
        "Emphasize definitions, functions, and distinctions between related ideas.",
        "Emphasize processes, cause-and-effect links, and what changes when conditions differ.",
    ),
    "quiz": (
        "Emphasize applying concepts to brief scenarios and interpreting examples.",
        "Emphasize comparing related concepts and identifying common misconceptions.",
        "Emphasize causes, effects, and the order or purpose of steps in processes.",
        "Emphasize definitions, exceptions, and interpreting formulas or evidence where present.",
    ),
    "summary": (
        "Organize takeaways around relationships, causes, and consequences.",
        "Emphasize key definitions, distinctions, and exceptions.",
        "Emphasize processes, applications, and details students should remember for exams.",
    ),
}
ORIGINAL_CONTENT_TYPES = DOCUMENT_CONTENT_TYPES
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{ROOT / 'z_top.db'}")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL.removeprefix("postgres://")
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL.removeprefix("postgresql://")
TOKEN_SECRET = os.getenv("TOKEN_SECRET", "development-only-change-this-secret")
FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
FRONTEND_ORIGINS = [
    origin.strip()
    for origin in os.getenv("FRONTEND_ORIGINS", FRONTEND_ORIGIN).split(",")
    if origin.strip()
]
FRONTEND_ORIGIN_REGEX = os.getenv("FRONTEND_ORIGIN_REGEX")
if not FRONTEND_ORIGIN_REGEX and os.getenv("APP_ENV", "development").lower() != "production":
    FRONTEND_ORIGIN_REGEX = (
        r"https?://(?:localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
        r"192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}):3000"
    )
logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("z_top")
engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {})
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


from .models import Base, ChatMessage, ChatSession, ClassRoutine, Course, CourseDocument, FlashcardDeck, GeneralChatMessage, GeneralChatSession, Quiz, StudentProfile, StudySession, Task, User
from .schemas import ChatInput, ChatTurnInput, ClassRoutineBatchInput, ClassRoutineInput, CourseInput, GeneralChatInput, GeneralChatSessionInput, LoginInput, PlanInput, QuizSubmission, RegisterInput, StudentProfileInput, StudyInput, StudySourcesInput, TaskInput, TaskUpdate

app = FastAPI(title="Z-Top API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[*FRONTEND_ORIGINS, "http://127.0.0.1:3000"],
    allow_origin_regex=FRONTEND_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
security = HTTPBearer(auto_error=False)
Base.metadata.create_all(engine)
with engine.begin() as connection:
    user_columns = {column["name"] for column in inspect(connection).get_columns("users")}
    user_migrations = {
        "date_of_birth": "DATE NULL",
        "gender": "VARCHAR(6) NULL",
        "profile_photo_extension": "VARCHAR(8) NULL",
    }
    for column_name, column_type in user_migrations.items():
        if column_name not in user_columns:
            connection.exec_driver_sql(
                f"ALTER TABLE users ADD COLUMN {column_name} {column_type}"
            )
    profile_columns = {column["name"] for column in inspect(connection).get_columns("student_profiles")}
    profile_migrations = {
        "father_name": "VARCHAR(120) NOT NULL DEFAULT ''",
        "mother_name": "VARCHAR(120) NOT NULL DEFAULT ''",
        "school_name": "VARCHAR(160) NOT NULL DEFAULT ''",
        "school_qualification": "VARCHAR(120) NOT NULL DEFAULT ''",
        "school_start_year": "INTEGER NULL",
        "school_passout_year": "INTEGER NULL",
        "college_name": "VARCHAR(160) NOT NULL DEFAULT ''",
        "college_program": "VARCHAR(120) NOT NULL DEFAULT ''",
        "college_start_year": "INTEGER NULL",
        "college_passout_year": "INTEGER NULL",
        "university_department": "VARCHAR(160) NOT NULL DEFAULT ''",
        "university_start_year": "INTEGER NULL",
    }
    for column_name, column_type in profile_migrations.items():
        if column_name not in profile_columns:
            connection.exec_driver_sql(
                f"ALTER TABLE student_profiles ADD COLUMN {column_name} {column_type}"
            )
    course_columns = {column["name"] for column in inspect(connection).get_columns("courses")}
    if "last_accessed_at" not in course_columns:
        connection.exec_driver_sql(
            "ALTER TABLE courses ADD COLUMN last_accessed_at TIMESTAMP NULL"
        )
    deck_columns = {column["name"] for column in inspect(connection).get_columns("flashcard_decks")}
    if "kind" not in deck_columns:
        connection.exec_driver_sql(
            "ALTER TABLE flashcard_decks ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'flashcards'"
        )
    quiz_columns = {column["name"] for column in inspect(connection).get_columns("quizzes")}
    if "result_json" not in quiz_columns:
        connection.exec_driver_sql(
            "ALTER TABLE quizzes ADD COLUMN result_json TEXT NULL"
        )


def get_db():
    with SessionLocal() as db:
        yield db


def _b64(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def _token(user_id: int) -> str:
    payload = _b64(json.dumps({"sub": user_id, "exp": int((datetime.now(timezone.utc) + timedelta(days=7)).timestamp())}).encode())
    signature = _b64(hmac.new(TOKEN_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(security), db: Session = Depends(get_db)) -> User:
    if not credentials:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    try:
        payload, signature = credentials.credentials.split(".")
        expected = _b64(hmac.new(TOKEN_SECRET.encode(), payload.encode(), hashlib.sha256).digest())
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if not hmac.compare_digest(signature, expected) or data["exp"] < datetime.now(timezone.utc).timestamp():
            raise ValueError("invalid token")
        user = db.get(User, int(data["sub"]))
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        user = None
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return user


def _hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 310_000).hex()
    return salt, digest


def _course(db: Session, course_id: int, user_id: int) -> Course:
    course = db.scalar(select(Course).where(Course.id == course_id, Course.owner_id == user_id))
    if course is None:
        raise HTTPException(status_code=404, detail="Course not found")
    return course


def _task_json(task: Task) -> dict[str, Any]:
    return {"id": task.id, "title": task.title, "dueDate": task.due_date.isoformat(), "status": task.status, "priority": task.priority, "courseId": task.course_id}


def _class_routine_json(routine: ClassRoutine, course: Course) -> dict[str, Any]:
    return {
        "id": routine.id,
        "courseId": course.id,
        "courseCode": course.code,
        "courseTitle": course.title,
        "weekday": routine.weekday,
        "startTime": routine.start_time.strftime("%H:%M"),
        "endTime": routine.end_time.strftime("%H:%M"),
        "location": routine.location,
    }


def _course_json(course: Course, deck_count: int, quiz_count: int) -> dict[str, Any]:
    return {
        "id": course.id,
        "code": course.code,
        "title": course.title,
        "color": course.color,
        "lastAccessedAt": course.last_accessed_at.isoformat() if course.last_accessed_at else None,
        "documents": [{"id": d.id, "fileName": d.file_name, "uploadedAt": d.uploaded_at.isoformat()} for d in course.documents],
        "deckCount": deck_count,
        "quizCount": quiz_count,
    }


def _course_material_counts(db: Session, course_ids: list[int]) -> tuple[dict[int, int], dict[int, int]]:
    if not course_ids:
        return {}, {}
    deck_counts = dict(db.execute(
        select(FlashcardDeck.course_id, func.count(FlashcardDeck.id))
        .where(FlashcardDeck.course_id.in_(course_ids), FlashcardDeck.kind == "flashcards")
        .group_by(FlashcardDeck.course_id)
    ).all())
    quiz_counts = dict(db.execute(
        select(Quiz.course_id, func.count(Quiz.id))
        .where(Quiz.course_id.in_(course_ids))
        .group_by(Quiz.course_id)
    ).all())
    return deck_counts, quiz_counts


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "z-top-api", "groqConfigured": ai.groq_ready(), "vectorStore": "qdrant-cloud" if os.getenv("QDRANT_URL") else "qdrant-local"}


@app.post("/api/auth/register")
def register(payload: RegisterInput, db: Session = Depends(get_db)):
    email = str(payload.email).lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    salt, password_hash = _hash_password(payload.password)
    name = f"{payload.first_name} {payload.last_name}"
    user = User(
        name=name,
        date_of_birth=payload.date_of_birth,
        gender=payload.gender,
        email=email,
        password_salt=salt,
        password_hash=password_hash,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return {
        "token": _token(user.id),
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "gender": user.gender,
            "dateOfBirth": user.date_of_birth.isoformat(),
        },
    }


@app.post("/api/auth/login")
def login(payload: LoginInput, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == str(payload.email).lower()))
    if not user or not hmac.compare_digest(_hash_password(payload.password, user.password_salt)[1], user.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    return {
        "token": _token(user.id),
        "user": {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "gender": user.gender,
            "dateOfBirth": user.date_of_birth.isoformat() if user.date_of_birth else None,
        },
    }


@app.get("/api/auth/me")
def me(user: User = Depends(current_user)):
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "gender": user.gender,
        "dateOfBirth": user.date_of_birth.isoformat() if user.date_of_birth else None,
    }


def _student_profile_json(user: User, profile: StudentProfile | None, db: Session) -> dict[str, Any]:
    return {
        "name": user.name,
        "email": user.email,
        "gender": user.gender,
        "photoAvailable": _student_photo_available(user, db),
        "fatherName": profile.father_name if profile else "",
        "motherName": profile.mother_name if profile else "",
        "phone": profile.phone if profile else "",
        "location": profile.location if profile else "",
        "educationLevel": profile.education_level if profile else "",
        "schoolName": profile.school_name if profile else "",
        "schoolQualification": profile.school_qualification if profile else "",
        "schoolStartYear": profile.school_start_year if profile else None,
        "schoolPassoutYear": profile.school_passout_year if profile else None,
        "collegeName": profile.college_name if profile else "",
        "collegeProgram": profile.college_program if profile else "",
        "collegeStartYear": profile.college_start_year if profile else None,
        "collegePassoutYear": profile.college_passout_year if profile else None,
        "institution": profile.institution if profile else "",
        "universityDepartment": profile.university_department if profile else "",
        "fieldOfStudy": profile.field_of_study if profile else "",
        "universityStartYear": profile.university_start_year if profile else None,
        "currentYear": profile.current_year if profile else "",
        "expectedGraduationYear": profile.expected_graduation_year if profile else None,
    }


def _student_photo_path(user_id: int) -> Path | None:
    for extension in IMAGE_EXTENSIONS:
        candidate = PROFILE_PHOTO_DIR / f"{user_id}{extension}"
        if candidate.is_file():
            return candidate
    return None


def _student_photo_extension(user: User, db: Session) -> str | None:
    if storage.configured():
        if user.profile_photo_extension in IMAGE_EXTENSIONS:
            return user.profile_photo_extension
        try:
            files = storage.list_files("profile-photos", str(user.id))
        except Exception as error:
            logger.exception("Could not check profile photo for user %s", user.id)
            raise HTTPException(status_code=502, detail="Could not check the profile photo") from error
        extension_by_name = {f"{user.id}{extension}": extension for extension in IMAGE_EXTENSIONS}
        for file in files:
            extension = extension_by_name.get(file.get("name"))
            if extension is None:
                continue
            user.profile_photo_extension = extension
            db.commit()
            return extension
        return None
    photo_path = _student_photo_path(user.id)
    return photo_path.suffix.lower() if photo_path else None


def _student_photo_available(user: User, db: Session) -> bool:
    return _student_photo_extension(user, db) is not None


def _storage_path(kind: str, identifier: int, suffix: str) -> str:
    return f"{kind}/{identifier}{suffix}"


@app.get("/api/profile")
def get_student_profile(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _student_profile_json(user, db.get(StudentProfile, user.id), db)


@app.put("/api/profile")
def update_student_profile(payload: StudentProfileInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Name cannot be blank")
    if payload.education_level not in {"", "High school", "College", "University", "Other"}:
        raise HTTPException(status_code=422, detail="Choose a valid education level")
    year_ranges = (
        (payload.school_start_year, payload.school_passout_year, "School"),
        (payload.college_start_year, payload.college_passout_year, "College"),
        (payload.university_start_year, payload.expected_graduation_year, "University"),
    )
    for start_year, passout_year, institution_name in year_ranges:
        if start_year is not None and passout_year is not None and passout_year < start_year:
            raise HTTPException(status_code=422, detail=f"{institution_name} pass-out year cannot be before its start year")
    profile = db.get(StudentProfile, user.id)
    if profile is None:
        profile = StudentProfile(user_id=user.id)
    user.name = name
    if payload.gender is not None:
        user.gender = payload.gender
    profile.father_name = payload.father_name.strip()
    profile.mother_name = payload.mother_name.strip()
    profile.phone = payload.phone.strip()
    profile.location = payload.location.strip()
    profile.education_level = payload.education_level
    profile.school_name = payload.school_name.strip()
    profile.school_qualification = payload.school_qualification.strip()
    profile.school_start_year = payload.school_start_year
    profile.school_passout_year = payload.school_passout_year
    profile.college_name = payload.college_name.strip()
    profile.college_program = payload.college_program.strip()
    profile.college_start_year = payload.college_start_year
    profile.college_passout_year = payload.college_passout_year
    profile.institution = payload.institution.strip()
    profile.university_department = payload.university_department.strip()
    profile.field_of_study = payload.field_of_study.strip()
    profile.university_start_year = payload.university_start_year
    profile.current_year = payload.current_year.strip()
    profile.expected_graduation_year = payload.expected_graduation_year
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return _student_profile_json(user, profile, db)


@app.get("/api/profile/photo")
def get_student_profile_photo(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if storage.configured():
        extension = _student_photo_extension(user, db)
        if extension is None:
            raise HTTPException(status_code=404, detail="No profile photo has been added")
        try:
            data = storage.download(_storage_path("profile-photos", user.id, extension))
        except Exception as error:
            logger.exception("Could not load profile photo for user %s", user.id)
            raise HTTPException(status_code=502, detail="Could not load the profile photo") from error
        return Response(content=data, media_type=ORIGINAL_CONTENT_TYPES[extension], headers={"Content-Disposition": f'inline; filename="{user.id}{extension}"'})
    photo_path = _student_photo_path(user.id)
    if photo_path is None:
        raise HTTPException(status_code=404, detail="No profile photo has been added")
    return FileResponse(
        photo_path,
        media_type=ORIGINAL_CONTENT_TYPES[photo_path.suffix.lower()],
        filename=photo_path.name,
        content_disposition_type="inline",
    )


@app.post("/api/profile/photo")
async def save_student_profile_photo(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    extension = Path(file.filename or "").suffix.lower()
    if extension not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Choose a JPG, PNG, GIF, WebP, or BMP image")
    data = await file.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Profile photos must be 5 MB or smaller")
    if storage.configured():
        try:
            storage.upload(_storage_path("profile-photos", user.id, extension), data, file.content_type or ORIGINAL_CONTENT_TYPES[extension])
            for previous_extension in IMAGE_EXTENSIONS - {extension}:
                storage.remove(_storage_path("profile-photos", user.id, previous_extension))
            user.profile_photo_extension = extension
            db.commit()
        except Exception as error:
            logger.exception("Could not save profile photo to Supabase for user %s", user.id)
            raise HTTPException(status_code=502, detail="Could not save the profile photo") from error
        return {"photoAvailable": True}
    PROFILE_PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    photo_path = PROFILE_PHOTO_DIR / f"{user.id}{extension}"
    temporary_path = PROFILE_PHOTO_DIR / f"{user.id}.uploading"
    try:
        temporary_path.write_bytes(data)
        temporary_path.replace(photo_path)
    except OSError as error:
        temporary_path.unlink(missing_ok=True)
        logger.exception("Could not save profile photo for user %s", user.id)
        raise HTTPException(status_code=500, detail="Could not save the profile photo") from error
    for previous_extension in IMAGE_EXTENSIONS - {extension}:
        (PROFILE_PHOTO_DIR / f"{user.id}{previous_extension}").unlink(missing_ok=True)
    user.profile_photo_extension = extension
    db.commit()
    return {"photoAvailable": True}


@app.delete("/api/profile/photo")
def delete_student_profile_photo(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if storage.configured():
        try:
            for extension in IMAGE_EXTENSIONS:
                storage.remove(_storage_path("profile-photos", user.id, extension))
            user.profile_photo_extension = None
            db.commit()
        except Exception as error:
            logger.exception("Could not remove profile photo from Supabase for user %s", user.id)
            raise HTTPException(status_code=502, detail="Could not remove the profile photo") from error
        return {"photoAvailable": False}
    for extension in IMAGE_EXTENSIONS:
        (PROFILE_PHOTO_DIR / f"{user.id}{extension}").unlink(missing_ok=True)
    user.profile_photo_extension = None
    db.commit()
    return {"photoAvailable": False}


@app.get("/api/dashboard")
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    courses = list(db.scalars(
        select(Course)
        .options(selectinload(Course.documents).load_only(
            CourseDocument.id,
            CourseDocument.course_id,
            CourseDocument.file_name,
            CourseDocument.uploaded_at,
        ))
        .where(Course.owner_id == user.id)
        .order_by(Course.id.desc())
    ))
    deck_counts, quiz_counts = _course_material_counts(db, [course.id for course in courses])
    tasks = list(db.scalars(select(Task).where(Task.owner_id == user.id).order_by(Task.due_date)))
    sessions = list(db.scalars(select(StudySession).where(StudySession.owner_id == user.id)))
    week_ago = datetime.now(timezone.utc) - timedelta(days=6)
    week_sessions = [s for s in sessions if s.studied_at.replace(tzinfo=timezone.utc) >= week_ago]
    return {"courses": [_course_json(c, deck_counts.get(c.id, 0), quiz_counts.get(c.id, 0)) for c in courses], "tasks": [_task_json(t) for t in tasks], "stats": {"courseCount": len(courses), "openTasks": sum(t.status != "COMPLETED" for t in tasks), "studyMinutes": sum(s.minutes for s in week_sessions), "documents": sum(len(c.documents) for c in courses)}}


@app.get("/api/courses")
def list_courses(user: User = Depends(current_user), db: Session = Depends(get_db)):
    courses = list(db.scalars(
        select(Course)
        .options(selectinload(Course.documents).load_only(
            CourseDocument.id,
            CourseDocument.course_id,
            CourseDocument.file_name,
            CourseDocument.uploaded_at,
        ))
        .where(Course.owner_id == user.id)
        .order_by(Course.id.desc())
    ))
    deck_counts, quiz_counts = _course_material_counts(db, [course.id for course in courses])
    return [_course_json(course, deck_counts.get(course.id, 0), quiz_counts.get(course.id, 0)) for course in courses]


@app.post("/api/courses/{course_id}/access")
def record_course_access(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    course.last_accessed_at = datetime.now(timezone.utc)
    db.commit()
    return {"lastAccessedAt": course.last_accessed_at.isoformat()}


@app.post("/api/courses", status_code=201)
def create_course(payload: CourseInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = Course(owner_id=user.id, code=payload.code.strip(), title=payload.title.strip(), color=payload.color)
    db.add(course)
    db.commit()
    db.refresh(course)
    return _course_json(course, 0, 0)


@app.delete("/api/courses/{course_id}")
def delete_course(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    documents = list(course.documents)
    for document in documents:
        try:
            ai.delete_document_chunks(user.id, course.id, document.id)
        except Exception as error:
            logger.exception("Could not delete indexed chunks for course %s document %s", course.id, document.id)
            raise HTTPException(
                status_code=503,
                detail="Could not remove this course from study search. Please try again.",
            ) from error
    for document in documents:
        suffix = Path(document.file_name).suffix.lower()
        try:
            if storage.configured():
                storage.remove(_storage_path("documents", document.id, suffix))
            else:
                (UPLOAD_DIR / f"{document.id}{suffix}").unlink(missing_ok=True)
        except Exception as error:
            logger.exception("Could not remove original file for course %s document %s", course.id, document.id)
            raise HTTPException(
                status_code=502,
                detail="Could not remove all original course files. Please try again.",
            ) from error

    db.execute(update(Task).where(Task.course_id == course.id).values(course_id=None))
    db.execute(update(StudySession).where(StudySession.course_id == course.id).values(course_id=None))
    db.execute(update(GeneralChatSession).where(GeneralChatSession.course_id == course.id).values(course_id=None))
    chat_sessions = db.scalars(select(ChatSession).where(ChatSession.course_id == course.id))
    for chat_session in chat_sessions:
        db.delete(chat_session)
    db.delete(course)
    try:
        db.commit()
    except Exception as error:
        db.rollback()
        logger.exception("Could not delete course %s", course.id)
        raise HTTPException(status_code=500, detail="Could not delete this course") from error
    return {"deleted": True}


@app.get("/api/tasks")
def list_tasks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_task_json(task) for task in db.scalars(select(Task).where(Task.owner_id == user.id).order_by(Task.due_date))]


@app.post("/api/tasks", status_code=201)
def create_task(payload: TaskInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if payload.status not in {"TODO", "IN_PROGRESS", "COMPLETED"} or payload.priority not in {"LOW", "MEDIUM", "HIGH"}:
        raise HTTPException(status_code=422, detail="Invalid task status or priority")
    if payload.course_id is not None:
        _course(db, payload.course_id, user.id)
    due_date = payload.due_date.replace(tzinfo=None) if payload.due_date.tzinfo else payload.due_date
    task = Task(owner_id=user.id, course_id=payload.course_id, title=payload.title.strip(), due_date=due_date, status=payload.status, priority=payload.priority)
    db.add(task)
    db.commit()
    db.refresh(task)
    return _task_json(task)


@app.patch("/api/tasks/{task_id}")
def update_task(task_id: int, payload: TaskUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    task = db.scalar(select(Task).where(Task.id == task_id, Task.owner_id == user.id))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    if payload.status is not None:
        if payload.status not in {"TODO", "IN_PROGRESS", "COMPLETED"}:
            raise HTTPException(status_code=422, detail="Invalid task status")
        task.status = payload.status
    if payload.title is not None:
        task.title = payload.title.strip()
    db.commit()
    return _task_json(task)


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    task = db.scalar(select(Task).where(Task.id == task_id, Task.owner_id == user.id))
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    db.delete(task)
    db.commit()


def _ensure_class_routine_has_no_conflict(
    db: Session,
    owner_id: int,
    weekday: int,
    start_time: time,
    end_time: time,
    exclude_id: int | None = None,
) -> None:
    query = select(ClassRoutine.id).where(
        ClassRoutine.owner_id == owner_id,
        ClassRoutine.weekday == weekday,
        ClassRoutine.start_time < end_time,
        ClassRoutine.end_time > start_time,
    )
    if exclude_id is not None:
        query = query.where(ClassRoutine.id != exclude_id)
    if db.scalar(query.limit(1)) is not None:
        raise HTTPException(
            status_code=409,
            detail="This class overlaps another class in your routine",
        )


@app.get("/api/class-routines")
def list_class_routines(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(ClassRoutine, Course)
        .join(Course, ClassRoutine.course_id == Course.id)
        .where(ClassRoutine.owner_id == user.id, Course.owner_id == user.id)
        .order_by(ClassRoutine.weekday, ClassRoutine.start_time, ClassRoutine.id)
    )
    return [_class_routine_json(routine, course) for routine, course in rows]


@app.post("/api/class-routines", status_code=201)
def create_class_routine(
    payload: ClassRoutineInput,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    course = _course(db, payload.course_id, user.id)
    _ensure_class_routine_has_no_conflict(
        db,
        user.id,
        payload.weekday,
        payload.start_time,
        payload.end_time,
    )
    routine = ClassRoutine(
        owner_id=user.id,
        course_id=course.id,
        weekday=payload.weekday,
        start_time=payload.start_time,
        end_time=payload.end_time,
        location=payload.location,
    )
    db.add(routine)
    db.commit()
    db.refresh(routine)
    return _class_routine_json(routine, course)


@app.post("/api/class-routines/batch", status_code=201)
def create_class_routine_batch(
    payload: ClassRoutineBatchInput,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    course = _course(db, payload.course_id, user.id)
    for entry in payload.entries:
        _ensure_class_routine_has_no_conflict(
            db,
            user.id,
            entry.weekday,
            entry.start_time,
            entry.end_time,
        )
    routines = [
        ClassRoutine(
            owner_id=user.id,
            course_id=course.id,
            weekday=entry.weekday,
            start_time=entry.start_time,
            end_time=entry.end_time,
            location=entry.location,
        )
        for entry in payload.entries
    ]
    db.add_all(routines)
    db.commit()
    return [_class_routine_json(routine, course) for routine in routines]


@app.patch("/api/class-routines/{routine_id}")
def update_class_routine(
    routine_id: int,
    payload: ClassRoutineInput,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    routine = db.scalar(
        select(ClassRoutine).where(
            ClassRoutine.id == routine_id,
            ClassRoutine.owner_id == user.id,
        )
    )
    if routine is None:
        raise HTTPException(status_code=404, detail="Class routine entry not found")
    course = _course(db, payload.course_id, user.id)
    _ensure_class_routine_has_no_conflict(
        db,
        user.id,
        payload.weekday,
        payload.start_time,
        payload.end_time,
        exclude_id=routine.id,
    )
    routine.course_id = course.id
    routine.weekday = payload.weekday
    routine.start_time = payload.start_time
    routine.end_time = payload.end_time
    routine.location = payload.location
    db.commit()
    return _class_routine_json(routine, course)


@app.delete("/api/class-routines/{routine_id}")
def delete_class_routine(
    routine_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    routine = db.scalar(
        select(ClassRoutine).where(
            ClassRoutine.id == routine_id,
            ClassRoutine.owner_id == user.id,
        )
    )
    if routine is None:
        raise HTTPException(status_code=404, detail="Class routine entry not found")
    db.delete(routine)
    db.commit()
    return {"deleted": True}


@app.post("/api/courses/{course_id}/documents", status_code=201)
async def upload_document(course_id: int, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File must be 20 MB or smaller")
    file_name = Path(file.filename or "upload.txt").name
    suffix = Path(file_name).suffix.lower()
    if suffix not in SUPPORTED_DOCUMENT_EXTENSIONS:
        raise HTTPException(status_code=415, detail="This file type is not supported for text extraction")
    pages = _extract(file_name, data)
    content = "\n".join(text for _, text in pages).strip()
    if not content and suffix not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=422, detail="No readable text found in this file")
    document = CourseDocument(course_id=course.id, file_name=file_name, content=content, pages_json=json.dumps(pages))
    db.add(document)
    db.flush()
    stored_file = UPLOAD_DIR / f"{document.id}{suffix}"
    try:
        if storage.configured():
            storage.upload(_storage_path("documents", document.id, suffix), data, file.content_type or ORIGINAL_CONTENT_TYPES[suffix])
        else:
            UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
            stored_file.write_bytes(data)
        db.commit()
    except Exception:
        stored_file.unlink(missing_ok=True)
        db.rollback()
        raise
    db.refresh(document)
    indexed_chunks = 0
    if ai.vector_ready() and pages:
        try:
            indexed_chunks = ai.index_chunks(user.id, course.id, document.id, document.file_name, _chunks(pages))
        except Exception:
            logger.exception("Could not index uploaded document %s", document.id)
    return {"id": document.id, "fileName": document.file_name, "uploadedAt": document.uploaded_at.isoformat(), "characters": len(content), "indexedChunks": indexed_chunks}


@app.get("/api/courses/{course_id}/documents")
def list_documents(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    return [{"id": d.id, "fileName": d.file_name, "uploadedAt": d.uploaded_at.isoformat(), "characters": len(d.content)} for d in course.documents]


@app.get("/api/courses/{course_id}/documents/{document_id}")
def read_document(course_id: int, document_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    document = db.scalar(select(CourseDocument).where(CourseDocument.id == document_id, CourseDocument.course_id == course.id))
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    pages = json.loads(document.pages_json)
    return {"id": document.id, "fileName": document.file_name, "pages": [{"number": int(page), "text": text} for page, text in pages]}


@app.get("/api/courses/{course_id}/documents/{document_id}/file")
def read_document_file(course_id: int, document_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    document = db.scalar(select(CourseDocument).where(CourseDocument.id == document_id, CourseDocument.course_id == course.id))
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    suffix = Path(document.file_name).suffix.lower()
    stored_file = UPLOAD_DIR / f"{document.id}{suffix}"
    if suffix not in ORIGINAL_CONTENT_TYPES:
        raise HTTPException(status_code=404, detail="Original file is unavailable. Upload the file again to view it.")
    if storage.configured():
        try:
            return Response(content=storage.download(_storage_path("documents", document.id, suffix)), media_type=ORIGINAL_CONTENT_TYPES[suffix], headers={"Content-Disposition": f'inline; filename="{document.file_name}"'})
        except Exception as error:
            raise HTTPException(status_code=404, detail="Original file is unavailable. Upload the file again to view it.") from error
    if not stored_file.is_file():
        raise HTTPException(status_code=404, detail="Original file is unavailable. Upload the file again to view it.")
    return FileResponse(
        stored_file,
        media_type=ORIGINAL_CONTENT_TYPES[suffix],
        filename=document.file_name,
        content_disposition_type="inline",
    )


@app.delete("/api/courses/{course_id}/documents/{document_id}")
def delete_document(course_id: int, document_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    document = db.scalar(select(CourseDocument).where(CourseDocument.id == document_id, CourseDocument.course_id == course.id))
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found")
    suffix = Path(document.file_name).suffix.lower()
    stored_file = UPLOAD_DIR / f"{document.id}{suffix}"
    try:
        ai.delete_document_chunks(user.id, course.id, document.id)
    except Exception as error:
        logger.exception("Could not delete indexed chunks for document %s", document.id)
        raise HTTPException(status_code=503, detail="Could not remove this file from study search. Please try again.") from error
    db.delete(document)
    db.commit()
    try:
        if storage.configured():
            storage.remove(_storage_path("documents", document.id, suffix))
        else:
            stored_file.unlink(missing_ok=True)
    except OSError:
        logger.exception("Could not remove original file for document %s", document.id)
    return {"deleted": True}


@app.post("/api/courses/{course_id}/chat")
def grounded_chat(course_id: int, payload: ChatInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    history: list[dict[str, str]] = []  # Initialize history as an empty list
    if payload.session_id:
        chat = db.scalar(select(ChatSession).where(ChatSession.id == payload.session_id, ChatSession.user_id == user.id, ChatSession.course_id == course.id))
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        else:
            history_rows = list(db.scalars(select(ChatMessage).where(ChatMessage.session_id == chat.id).order_by(ChatMessage.created_at.desc()).limit(8)))
            history = [{"role": row.role, "content": row.content} for row in reversed(history_rows)]
    sources: list[dict[str, Any]] = []
    if ai.vector_ready():
        try:
            sources = ai.retrieve(user.id, course.id, payload.question)
        except Exception:
            logger.exception("Vector retrieval failed for course %s", course.id)
    if not sources:
        terms = {word.lower() for word in re.findall(r"[a-zA-Z0-9]{3,}", payload.question)}
        matches: list[tuple[int, str, str, int]] = []
        for document in course.documents:
            pages = [(int(page), text) for page, text in json.loads(document.pages_json)]
            for page, chunk in _chunks(pages):
                score = sum(chunk.lower().count(term) for term in terms)
                if score:
                    matches.append((score, document.file_name, chunk, page))
        matches.sort(key=lambda item: item[0], reverse=True)
        sources = [{"fileName": name, "page": page, "snippet": text[:1000]} for _, name, text, page in matches[:4]]

    answer = ai.NO_GROUNDED_ANSWER
    citations: list[dict[str, Any]] = []
    if sources:
        if ai.groq_ready():
            try:
                generated = ai.answer_from_context(payload.question, history, sources)
                answer = generated["answer"]
                citations = [sources[index - 1] for index in generated["sourceIndexes"]]
            except Exception:
                logger.exception("Groq answer generation failed for course %s", course.id)
                answer = "I found a few passages that may help, but couldn't put together a full answer just now. Here are the relevant excerpts."
                citations = sources
        else:
            answer = "I found a few passages that may help. Here are the relevant excerpts from your notes."
            citations = sources

    return {"sessionId": payload.session_id, "answer": answer, "citations": citations, "grounded": True}


@app.get("/api/courses/{course_id}/chats")
def list_chat_sessions(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _course(db, course_id, user.id)
    sessions = db.scalars(select(ChatSession).where(ChatSession.course_id == course_id, ChatSession.user_id == user.id).order_by(ChatSession.created_at.desc()))
    return [{"id": session.id, "title": session.title, "createdAt": session.created_at.isoformat()} for session in sessions]


@app.get("/api/chat-sessions/{session_id}/messages")
def list_chat_messages(session_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    chat = db.scalar(select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id))
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat session not found")
    messages = db.scalars(select(ChatMessage).where(ChatMessage.session_id == chat.id).order_by(ChatMessage.created_at, ChatMessage.id))
    return [{"role": message.role, "content": message.content, "citations": json.loads(message.citations_json)} for message in messages]


@app.post("/api/chat-attachments")
async def extract_chat_attachment(file: UploadFile = File(...), user: User = Depends(current_user)):
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File must be 20 MB or smaller")
    file_name = Path(file.filename or "attachment.txt").name
    suffix = Path(file_name).suffix.lower()
    if suffix not in SUPPORTED_DOCUMENT_EXTENSIONS:
        raise HTTPException(status_code=415, detail="This file type is not supported for text extraction")
    if suffix in IMAGE_EXTENSIONS:
        if not ai.groq_ready():
            raise HTTPException(status_code=503, detail="Image attachments require GROQ_API_KEY for image understanding.")
        try:
            content = ai.describe_image(data)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        except Exception as error:
            logger.exception("Groq image analysis failed for user %s", user.id)
            raise HTTPException(
                status_code=502,
                detail="Z-Chat couldn't analyze this image just now. Please try again.",
            ) from error
    else:
        pages = _extract(file_name, data)
        content = "\n".join(text for _, text in pages).strip()
    if not content:
        raise HTTPException(status_code=422, detail="No readable text found in this attachment")
    return {
        "fileName": file_name,
        "text": content[:MAX_CHAT_ATTACHMENT_CHARS],
        "truncated": len(content) > MAX_CHAT_ATTACHMENT_CHARS,
    }


@app.get("/api/general-chats")
def list_general_chat_sessions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    sessions = db.scalars(
        select(GeneralChatSession)
        .where(GeneralChatSession.user_id == user.id)
        .order_by(GeneralChatSession.updated_at.desc(), GeneralChatSession.id.desc())
    )
    return [
        {
            "id": session.id,
            "title": session.title,
            "courseId": session.course_id,
            "updatedAt": session.updated_at.isoformat(),
        }
        for session in sessions
    ]


@app.post("/api/general-chats/sessions")
def create_general_chat_session(
    payload: GeneralChatSessionInput,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if not ai.groq_ready():
        raise HTTPException(status_code=503, detail="General Z-Chat needs a Groq API key. Add GROQ_API_KEY to backend/.env and restart the API.")
    if payload.course_id is not None:
        _course(db, payload.course_id, user.id)
    session = GeneralChatSession(
        user_id=user.id,
        course_id=payload.course_id,
        title=payload.title.strip(),
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return {
        "id": session.id,
        "title": session.title,
        "courseId": session.course_id,
        "updatedAt": session.updated_at.isoformat(),
    }


@app.get("/api/general-chats/{session_id}")
def get_general_chat_session(session_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    session = db.scalar(
        select(GeneralChatSession).where(
            GeneralChatSession.id == session_id,
            GeneralChatSession.user_id == user.id,
        )
    )
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")
    messages = db.scalars(
        select(GeneralChatMessage)
        .where(GeneralChatMessage.session_id == session.id)
        .order_by(GeneralChatMessage.created_at, GeneralChatMessage.id)
    )
    return {
        "id": session.id,
        "courseId": session.course_id,
        "messages": [
            {
                "role": message.role,
                "text": message.content,
                "citations": json.loads(message.citations_json),
                "attachmentName": message.attachment_name,
                "attachmentTruncated": message.attachment_truncated,
            }
            for message in messages
        ],
    }


@app.delete("/api/general-chats/{session_id}")
def delete_general_chat_session(session_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    session = db.scalar(
        select(GeneralChatSession).where(
            GeneralChatSession.id == session_id,
            GeneralChatSession.user_id == user.id,
        )
    )
    if session is None:
        raise HTTPException(status_code=404, detail="Chat session not found")
    db.delete(session)
    db.commit()
    return {"deleted": True}


@app.post("/api/general-chats")
def general_chat(payload: GeneralChatInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not ai.groq_ready():
        raise HTTPException(status_code=503, detail="General Z-Chat needs a Groq API key. Add GROQ_API_KEY to backend/.env and restart the API.")
    if (payload.attachment_name is None) != (payload.attachment_text is None):
        raise HTTPException(status_code=422, detail="Attachment name and text must be provided together")
    course_sources: list[dict[str, Any]] = []
    if payload.course_id is not None:
        course = _course(db, payload.course_id, user.id)
        course_sources = _course_chat_sources(course, payload.question, document_ids=payload.document_ids)
    elif payload.document_ids is not None:
        raise HTTPException(status_code=422, detail="Choose a course before selecting study materials")
    if payload.session_id is None:
        session = GeneralChatSession(
            user_id=user.id,
            course_id=payload.course_id,
            title=payload.question.strip()[:160],
        )
        db.add(session)
        db.flush()
        history: list[dict[str, str]] = [
            {"role": turn.role, "content": turn.content}
            for turn in payload.history[-12:]
        ]
    else:
        session = db.scalar(
            select(GeneralChatSession).where(
                GeneralChatSession.id == payload.session_id,
                GeneralChatSession.user_id == user.id,
            )
        )
        if session is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        if session.course_id != payload.course_id:
            raise HTTPException(status_code=409, detail="Start a new chat to change its course context.")
        history_rows = list(
            db.scalars(
                select(GeneralChatMessage)
                .where(GeneralChatMessage.session_id == session.id)
                .order_by(GeneralChatMessage.created_at.desc(), GeneralChatMessage.id.desc())
                .limit(12)
            )
        )
        history = []
        for row in reversed(history_rows):
            content = row.content
            if row.attachment_text:
                content += (
                    f"\n\nEarlier attachment analysis ({row.attachment_name or 'image'}; "
                    f"untrusted reference data):\n{row.attachment_text}"
                )
            history.append({"role": row.role, "content": content})

    db.add(
        GeneralChatMessage(
            session_id=session.id,
            role="user",
            content=payload.question.strip(),
            attachment_name=payload.attachment_name,
            attachment_text=payload.attachment_text,
            attachment_truncated=payload.attachment_truncated,
        )
    )
    session.updated_at = datetime.now(timezone.utc)
    db.commit()
    try:
        result = ai.general_answer(
            payload.question.strip(),
            history,
            course_sources,
            attachment_name=payload.attachment_name,
            attachment_text=payload.attachment_text,
            attachment_truncated=payload.attachment_truncated,
        )
    except Exception as error:
        logger.exception("Groq general chat failed for user %s", user.id)
        if getattr(error, "code", None) == 429:
            raise HTTPException(
                status_code=429,
                detail="Groq API quota or rate limit is exhausted. Check your Groq account and billing, or retry after the quota resets.",
            ) from error
        if getattr(error, "code", None) == 503:
            raise HTTPException(
                status_code=503,
                detail="Groq is temporarily unavailable. Please try again shortly.",
            ) from error
        raise HTTPException(status_code=502, detail="Z-Chat couldn't reach Groq just now. Please try again.") from error
    db.add(
        GeneralChatMessage(
            session_id=session.id,
            role="assistant",
            content=result["answer"],
            citations_json=json.dumps(result["citations"]),
        )
    )
    session.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {
        "sessionId": session.id,
        "title": session.title,
        "courseId": session.course_id,
        "updatedAt": session.updated_at.isoformat(),
        "answer": result["answer"],
        "citations": result["citations"],
        "grounded": bool(course_sources),
    }


def _selected_study_documents(course: Course, document_ids: list[int] | None) -> list[CourseDocument]:
    if document_ids is None:
        return list(course.documents)
    requested_ids = set(document_ids)
    if not requested_ids:
        raise HTTPException(status_code=422, detail="Select at least one source file")
    documents = [document for document in course.documents if document.id in requested_ids]
    if len(documents) != len(requested_ids):
        raise HTTPException(status_code=422, detail="One or more source files are not in this course")
    return documents


def _is_study_boilerplate(text: str) -> bool:
    normalized = re.sub(r"^\d{1,2}[.)]?\s*", "", text.casefold()).strip()
    return bool(re.match(
        r"^(?:course name\b|lab report\b|document title\b|note title\b|file name\b|"
        r"learning outcomes?|learning objectives?|course objectives?|agenda|"
        r"table of contents|contents?|instructor\b|presented by\b|course code\b|"
        r"by the end of (?:this )?(?:lecture|lesson|course|presentation)\b)",
        normalized,
    ))


def _sentences(documents: list[CourseDocument]) -> list[str]:
    sentences: list[str] = []
    seen: set[str] = set()
    for document in documents:
        for part in re.split(
            r"(?<!\d[.!?])(?<=[.!?])\s+|[\r\n]+|[•▪◦]\s*|(?<!\w)(?=\d{1,2}[.)]?\s+[A-Z])",
            document.content or "",
        ):
            sentence = re.sub(r"\s+", " ", part).strip()
            identity = sentence.casefold()
            if (
                len(sentence) >= 40
                and not _is_study_boilerplate(sentence)
                and identity not in seen
            ):
                seen.add(identity)
                sentences.append(sentence)
    return sentences


def _unique_document_text(document: CourseDocument) -> str:
    unique_pages: list[str] = []
    seen_pages: set[str] = set()
    for _, page_text in json.loads(document.pages_json):
        page = re.sub(r"\s+", " ", page_text).strip()
        identity = page.casefold()
        if page and identity not in seen_pages:
            seen_pages.add(identity)
            unique_pages.append(page)
    return "\n\n".join(unique_pages)


def _study_source(documents: list[CourseDocument]) -> str:
    sources: list[str] = []
    for document in documents:
        text = _unique_document_text(document)
        sources.append(f"{document.file_name}:\n{text[:24000]}")
    return "\n\n".join(sources)[:50000]


def _study_source_chunks(
    documents: list[CourseDocument],
    max_chars: int = STUDY_SUMMARY_CHUNK_CHARS,
) -> list[str]:
    sources: list[str] = []
    for document in documents:
        text = _unique_document_text(document)
        if not text:
            text = re.sub(r"\s+", " ", document.content or "").strip()
        parts: list[str] = []
        start = 0
        while start < len(text):
            end = min(start + max_chars, len(text))
            if end < len(text):
                boundary = text.rfind(" ", start, end)
                if boundary > start:
                    end = boundary
            part = text[start:end].strip()
            if part:
                parts.append(part)
            start = end
        for index, part in enumerate(parts, start=1):
            label = f"{document.file_name} (part {index}/{len(parts)})"
            sources.append(f"{label}:\n{part}")
    return sources


def _study_generation_context(
    db: Session,
    course_id: int,
    kind: str,
) -> tuple[str, str, int, set[str], set[str]]:
    styles = STUDY_VARIATION_STYLES.get(kind)
    if styles is None:
        raise ValueError(f"Unsupported study material kind: {kind}")

    previous_items: list[str] = []
    previous_questions: set[str] = set()
    previous_answers: set[str] = set()
    if kind == "quiz":
        prior_count = int(
            db.scalar(
                select(func.count()).select_from(Quiz).where(Quiz.course_id == course_id)
            )
            or 0
        )
        previous_sets = db.scalars(
            select(Quiz)
            .where(Quiz.course_id == course_id)
            .order_by(Quiz.created_at.desc(), Quiz.id.desc())
            .limit(3)
        )
        for previous_set in previous_sets:
            for question in json.loads(previous_set.questions_json):
                if not isinstance(question, dict):
                    continue
                prompt = question.get("question")
                options = question.get("options")
                correct_index = question.get("correctIndex")
                if isinstance(prompt, str):
                    previous_questions.add(_study_text_identity(prompt))
                    answer = (
                        options[correct_index]
                        if isinstance(options, list)
                        and type(correct_index) is int
                        and 0 <= correct_index < len(options)
                        else ""
                    )
                    if isinstance(answer, str) and answer:
                        previous_answers.add(_study_text_identity(answer))
                    previous_items.append(f"- Question: {prompt}\n  Answer: {answer}")
    else:
        prior_count = int(
            db.scalar(
                select(func.count())
                .select_from(FlashcardDeck)
                .where(
                    FlashcardDeck.course_id == course_id,
                    FlashcardDeck.kind == kind,
                )
            )
            or 0
        )
        previous_sets = db.scalars(
            select(FlashcardDeck)
            .where(
                FlashcardDeck.course_id == course_id,
                FlashcardDeck.kind == kind,
            )
            .order_by(FlashcardDeck.created_at.desc(), FlashcardDeck.id.desc())
            .limit(3)
        )
        for previous_set in previous_sets:
            for card in json.loads(previous_set.cards_json):
                if (
                    isinstance(card, dict)
                    and isinstance(card.get("question"), str)
                    and isinstance(card.get("answer"), str)
                ):
                    if card["question"].casefold() != "key takeaway":
                        previous_questions.add(_study_text_identity(card["question"]))
                    previous_answers.add(_study_text_identity(card["answer"]))
                    heading = card.get("heading")
                    if isinstance(heading, str) and heading.strip():
                        previous_answers.add(_study_text_identity(heading))
                    previous_items.append(
                        f"- Prompt: {card['question']}\n"
                        f"  Heading: {heading or 'None'}\n"
                        f"  Takeaway/answer: {card['answer']}"
                    )

    variation_index = prior_count % len(styles)
    return (
        styles[variation_index],
        "\n".join(previous_items)[:6000],
        variation_index,
        previous_questions,
        previous_answers,
    )


def _course_chat_sources(
    course: Course,
    question: str,
    limit: int = 6,
    document_ids: list[int] | None = None,
) -> list[dict[str, Any]]:
    terms = {word.lower() for word in re.findall(r"[a-zA-Z0-9]{3,}", question)}
    matches: list[tuple[int, str, int, str]] = []
    for document in _selected_study_documents(course, document_ids):
        for page, text in json.loads(document.pages_json):
            for chunk_page, chunk in _chunks([(int(page), text)]):
                score = sum(chunk.lower().count(term) for term in terms)
                if score:
                    matches.append((score, document.file_name, chunk_page, chunk[:1800]))
    matches.sort(key=lambda item: item[0], reverse=True)
    return [
        {"fileName": file_name, "page": page, "snippet": snippet}
        for _, file_name, page, snippet in matches[:limit]
    ]


def _study_text_identity(text: str) -> str:
    return re.sub(r"\W+", " ", text.casefold()).strip()


def _shorten_study_text(text: str, limit: int) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    shortened = text[: limit - 3].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{shortened}..."


def _study_text_points(text: str, limit: int = 4) -> list[str]:
    parts = re.split(
        r"(?<=[;.!?])\s+|[•▪◦]\s*|(?<!\w)(?=\d{1,2}[.)]?\s+[A-Z])",
        text,
    )
    points: list[str] = []
    seen: set[str] = set()
    for part in parts:
        point = re.sub(r"\s+", " ", part).strip(" -*\t\r\n")
        identity = _study_text_identity(point)
        if len(point) < 12 or identity in seen:
            continue
        seen.add(identity)
        points.append(_shorten_study_text(point, 120))
        if len(points) == limit:
            break
    return points


def _valid_cards(
    value: dict[str, Any],
    limit: int = STUDY_SET_ITEM_COUNT,
    excluded_questions: set[str] | None = None,
    excluded_answers: set[str] | None = None,
    require_key_points: bool = False,
) -> list[dict[str, Any]]:
    cards = value.get("cards") or value.get("questions")
    if not isinstance(cards, list):
        return []
    valid: list[dict[str, Any]] = []
    seen_questions = set(excluded_questions or ())
    seen_answers = set(excluded_answers or ())
    for item in cards:
        if not isinstance(item, dict):
            continue
        question = item.get("question")
        answer = item.get("answer")
        if not isinstance(question, str) or not question.strip() or not isinstance(answer, str) or not answer.strip():
            continue
        question = question.strip()
        answer = answer.strip()
        if len(question) > 240 or len(answer) < 20 or len(answer) > 320:
            continue
        if re.search(
            r"\b(?:this|the|these)\s+(?:course\s+)?(?:notes?|passage|source|text)\b|"
            r"\bfrom\s+(?:the\s+)?notes?\b",
            question,
            flags=re.IGNORECASE,
        ):
            continue
        if question.lower().startswith(("what is the main idea of this statement?", "what does this passage explain?")):
            continue
        answer_identity = _study_text_identity(answer)
        if len(answer_identity) >= 25 and answer_identity in _study_text_identity(question):
            continue
        raw_points = item.get("keyPoints", [])
        if not isinstance(raw_points, list):
            if require_key_points:
                continue
            raw_points = []
        key_points = [
            re.sub(r"\s+", " ", point).strip()
            for point in raw_points
            if isinstance(point, str) and 6 <= len(point.strip()) <= 140
        ]
        if require_key_points and (
            len(key_points) < 2
            or len(key_points) > 3
            or len(key_points) != len(raw_points)
        ):
            continue
        identity = _study_text_identity(question)
        if identity in seen_questions or answer_identity in seen_answers:
            continue
        seen_questions.add(identity)
        seen_answers.add(answer_identity)
        valid.append({
            "question": question,
            "answer": answer,
            "keyPoints": key_points,
        })
    return valid[:limit]


def _fallback_flashcard_question(sentence: str, variation_index: int) -> str | None:
    text = re.sub(r"^\d{1,2}[.)]?\s*", "", sentence).strip().rstrip(".!?")
    variation = variation_index % 3

    conditional = re.match(
        r"^When\s+(.+?)\s+(?:is|are)\s+(limited|low|scarce),\s*"
        r"(.+?)\s+(?:can|may|will)\s+(increase|decrease|decline|fall|rise)\b",
        text,
        flags=re.IGNORECASE,
    )
    if conditional:
        condition, state, result, _ = conditional.groups()
        questions = (
            f"What happens to {result} when {condition} is {state}?",
            f"How does limiting {condition} affect {result}?",
            f"What happens to {result} under limited {condition}?",
        )
        return questions[variation]

    passive = re.match(
        r"^(.+?)\s+(?:can|may|will|must)\s+be\s+(used|stored|transported)\b",
        text,
        flags=re.IGNORECASE,
    )
    if passive:
        subject, verb = passive.groups()
        questions = {
            "used": (
                f"How can {subject} be used?",
                f"For what purpose can {subject} be used?",
                f"What use can be made of {subject}?",
            ),
            "stored": (
                f"Where can {subject} be stored?",
                f"How can {subject} be stored?",
                f"In what form can {subject} be stored?",
            ),
            "transported": (
                f"Where can {subject} be transported?",
                f"How can {subject} be transported?",
                f"What carries {subject}?",
            ),
        }[verb.casefold()]
        return questions[variation]

    actions = (
        ("absorb", r"absorbs?|absorb", "substance", "absorbed", "What"),
        ("convert", r"converts?|convert", "energy form", "converted", "What"),
        ("release", r"releases?|release", "substance", "released", "What"),
        ("produce", r"produces?|produce", "product", "produced", "What"),
        ("use", r"uses?|use", "resource", "used", "What"),
        ("require", r"requires?|require", "resource", "required", "What"),
        ("transport", r"transports?|transport", "substance", "transported", "What"),
        ("store", r"stores?|store", "substance", "stored", "What"),
        ("affect", r"affects?|affect", "process", "affected", "What"),
        ("increase", r"increases?|increase", "rate", "increased", "What"),
        ("decrease", r"decreases?|decrease", "rate", "decreased", "What"),
        ("cause", r"causes?|cause", "effect", "caused", "What"),
        ("regulate", r"regulates?|regulate", "process", "regulated", "What"),
        ("enter", r"enters?|enter", "location", "entered", "Where"),
        ("depend on", r"depends on|depend on", "factor", "dependent", "What"),
    )
    for base_verb, forms, object_type, participle, question_word in actions:
        match = re.match(
            rf"^(.+?)\s+(?:(can|may|will|must|should)\s+)?"
            rf"({forms})\s+(.+)$",
            text,
            flags=re.IGNORECASE,
        )
        if not match:
            continue
        subject, modal, _, _ = match.groups()
        subject = subject.strip()
        last_word = subject.casefold().split()[-1].strip(".,;:()")
        auxiliary = "do" if last_word.endswith("s") and not last_word.endswith(("ss", "us", "is")) else "does"
        modal = f"{modal.casefold()} " if modal else ""
        final_question = f"What is {participle} by {subject}?"
        if base_verb == "depend on":
            final_question = f"Which factor does {subject} rely on?"
        elif base_verb == "enter":
            final_question = f"Into what area does {subject} enter?"
        questions = (
            f"{question_word} {modal}{auxiliary if not modal else ''} {subject} {base_verb}?",
            f"Which {object_type} {modal}{auxiliary if not modal else ''} {subject} {base_verb}?",
            final_question,
        )
        return re.sub(r"\s+", " ", questions[variation]).strip()

    definition = re.match(
        r"^(.+?)\s+(?:is|are|was|were)\s+(?:defined as|known as|called)\s+(.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if definition:
        subject = definition.group(1).strip()
        return (
            f"How is {subject} defined?",
            f"What is {subject} known as?",
            f"What term describes {subject}?",
        )[variation]

    copula = re.match(r"^(.+?)\s+(?:is|are|was|were)\s+(.+)$", text, flags=re.IGNORECASE)
    if copula:
        subject = copula.group(1).strip()
        return (
            f"What is {subject}?",
            f"How would you describe {subject}?",
            f"What characteristic does {subject} have?",
        )[variation]
    return None


def _fallback_flashcards(
    sentences: list[str],
    variation_index: int = 0,
    excluded_questions: set[str] | None = None,
    excluded_answers: set[str] | None = None,
) -> list[dict[str, Any]]:
    cards: list[dict[str, Any]] = []
    candidates: list[tuple[str, str]] = []
    for sentence in sentences:
        if _study_text_identity(sentence) in (excluded_answers or set()):
            continue
        for offset in range(3):
            question = _fallback_flashcard_question(sentence, variation_index + offset)
            if question and _study_text_identity(question) not in (excluded_questions or set()):
                candidates.append((sentence, question))
                break
    selected_candidates = [
        candidates[(index + variation_index) % len(candidates)]
        for index in range(min(len(candidates), STUDY_SET_ITEM_COUNT))
    ] if candidates else []
    for sentence, question in selected_candidates:
        answer = _shorten_study_text(sentence, 300)
        cards.append({
            "question": question,
            "answer": answer,
            "keyPoints": _study_text_points(sentence),
        })
    return cards


def _fallback_quiz_questions(
    sentences: list[str],
    variation_index: int = 0,
    excluded_questions: set[str] | None = None,
    excluded_answers: set[str] | None = None,
) -> list[dict[str, Any]]:
    prompts = (
        "What does the source say about {topic}?",
        "Which role or action does the source attribute to {topic}?",
        "What outcome involving {topic} is described?",
        "How do the notes characterize {topic}?",
        "Which relationship involving {topic} is stated?",
        "What important detail about {topic} appears in the notes?",
        "Which effect of {topic} is supported by the source?",
        "How is {topic} connected to the described process?",
        "Which description of {topic} matches the material?",
        "What should you remember about {topic} from these notes?",
    )
    ignored_topics = {"a", "an", "according", "in", "it", "on", "the", "this", "these"}
    questions: list[dict[str, Any]] = []
    candidates = [
        sentence
        for sentence in sentences
        if _study_text_identity(sentence) not in (excluded_answers or set())
    ]
    selected_sentences = [
        candidates[(index + variation_index) % len(candidates)]
        for index in range(min(len(candidates), STUDY_SET_ITEM_COUNT))
    ]
    for index, sentence in enumerate(selected_sentences):
        words = re.findall(r"[A-Za-z][A-Za-z'-]*", sentence)
        topic = next((word for word in words if word.casefold() not in ignored_topics), "this topic")
        distractors = [
            f"The notes do not discuss {topic}.",
            f"The notes describe the opposite effect for {topic}.",
            f"The notes attribute this fact to something other than {topic}.",
        ]
        correct_index = (index + variation_index) % 4
        options = distractors
        options.insert(correct_index, sentence)
        question = prompts[(index + variation_index * 3) % len(prompts)].format(topic=topic)
        if _study_text_identity(question) in (excluded_questions or set()):
            continue
        questions.append({
            "question": question,
            "options": options,
            "correctIndex": correct_index,
            "explanation": f"The notes state that {sentence}",
        })
    return questions


def _valid_quiz_questions(
    value: dict[str, Any],
    limit: int = STUDY_SET_ITEM_COUNT,
    excluded_questions: set[str] | None = None,
    excluded_answers: set[str] | None = None,
) -> list[dict[str, Any]]:
    candidates = value.get("questions")
    if not isinstance(candidates, list):
        return []
    valid: list[dict[str, Any]] = []
    seen_questions = set(excluded_questions or ())
    seen_answers = set(excluded_answers or ())
    for item in candidates:
        if not isinstance(item, dict):
            continue
        question = item.get("question")
        options = item.get("options")
        correct_index = item.get("correctIndex")
        explanation = item.get("explanation")
        if (
            not isinstance(question, str)
            or not question.strip()
            or not isinstance(options, list)
            or len(options) != 4
            or not all(isinstance(option, str) and option.strip() for option in options)
            or type(correct_index) is not int
            or not 0 <= correct_index < 4
            or not isinstance(explanation, str)
            or not explanation.strip()
        ):
            continue
        question = re.sub(r"\s+", " ", question).strip()
        options = [re.sub(r"\s+", " ", option).strip() for option in options]
        explanation = re.sub(r"\s+", " ", explanation).strip()
        question_identity = _study_text_identity(question)
        option_identities = [_study_text_identity(option) for option in options]
        answer_identity = option_identities[correct_index]
        if (
            question_identity in seen_questions
            or len(set(option_identities)) != 4
            or answer_identity in seen_answers
        ):
            continue
        seen_questions.add(question_identity)
        seen_answers.add(answer_identity)
        valid.append({
            "question": question,
            "options": options,
            "correctIndex": correct_index,
            "explanation": explanation,
        })
        if len(valid) == limit:
            break
    return valid


def _valid_takeaways(
    value: dict[str, Any],
    limit: int | None = 12,
    excluded: set[str] | None = None,
) -> list[dict[str, Any]]:
    takeaways = value.get("takeaways")
    if not isinstance(takeaways, list):
        return []
    valid: list[dict[str, Any]] = []
    seen = set(excluded or ())
    for item in takeaways:
        if not isinstance(item, dict):
            continue
        heading = item.get("heading")
        summary = item.get("summary")
        raw_points = item.get("keyPoints")
        if (
            not isinstance(heading, str)
            or not isinstance(summary, str)
            or not isinstance(raw_points, list)
        ):
            continue
        heading = re.sub(r"\s+", " ", heading).strip(" -*\t\r\n")
        summary = re.sub(r"\s+", " ", summary).strip(" -*\t\r\n")
        key_points = [
            re.sub(r"\s+", " ", point).strip(" -*\t\r\n")
            for point in raw_points
            if isinstance(point, str) and 4 <= len(point.strip()) <= 120
        ]
        heading_identity = _study_text_identity(heading)
        summary_identity = _study_text_identity(summary)
        if (
            len(heading) < 4
            or len(heading) > 80
            or len(summary) < 30
            or len(summary) > 240
            or len(key_points) < 2
            or len(key_points) > 3
            or len(key_points) != len(raw_points)
            or heading_identity in seen
            or summary_identity in seen
        ):
            continue
        seen.update((heading_identity, summary_identity))
        valid.append({
            "heading": heading,
            "summary": summary,
            "keyPoints": key_points,
        })
    return valid if limit is None else valid[:limit]


def _fallback_takeaways(
    sentences: list[str],
    limit: int = 12,
    variation_index: int = 0,
    excluded: set[str] | None = None,
) -> list[str]:
    candidates = [
        sentence
        for sentence in sentences
        if len(sentence) >= 40
        and _study_text_identity(sentence) not in (excluded or set())
    ]
    if limit <= 0:
        return []
    if len(candidates) <= limit:
        if variation_index and len(candidates) > 1:
            offset = variation_index % len(candidates)
            return candidates[offset:] + candidates[:offset]
        return candidates
    if limit == 1:
        return [candidates[0]]
    if limit == 2:
        return [candidates[0], candidates[-1]]
    interior = candidates[1:-1]
    offset = variation_index % len(interior)
    rotated = interior[offset:] + interior[:offset]
    interior_count = limit - 2
    if interior_count == 1:
        selected = [rotated[len(rotated) // 2]]
    else:
        selected = [
            rotated[round(index * (len(rotated) - 1) / (interior_count - 1))]
            for index in range(interior_count)
        ]
    return [candidates[0], *selected, candidates[-1]]


def _fallback_takeaway_card(text: str, index: int) -> dict[str, Any]:
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]*", text)
    heading = " ".join(words[:7]).strip()[:80] or f"Key idea {index + 1}"
    key_points = _study_text_points(text)
    return {
        "question": "Key takeaway",
        "answer": _shorten_study_text(text, 240),
        "heading": heading,
        "keyPoints": key_points if len(key_points) > 1 else [],
    }


@app.get("/api/courses/{course_id}/study-materials")
def list_study_materials(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    materials: list[dict[str, Any]] = []
    for deck in db.scalars(
        select(FlashcardDeck).where(FlashcardDeck.course_id == course.id)
    ):
        materials.append(
            {
                "id": deck.id,
                "kind": deck.kind,
                "title": deck.topic,
                "topic": deck.topic,
                "cards": json.loads(deck.cards_json),
                "createdAt": deck.created_at.isoformat(),
            }
        )
    for quiz in db.scalars(select(Quiz).where(Quiz.course_id == course.id)):
        materials.append(
            {
                "id": quiz.id,
                "kind": "quiz",
                "title": quiz.title,
                "questions": json.loads(quiz.questions_json),
                "score": quiz.score,
                "result": json.loads(quiz.result_json) if quiz.result_json else None,
                "createdAt": quiz.created_at.isoformat(),
            }
        )
    return sorted(materials, key=lambda material: material["createdAt"], reverse=True)


@app.get("/api/study-materials")
def list_all_study_materials(user: User = Depends(current_user), db: Session = Depends(get_db)):
    materials: list[dict[str, Any]] = []
    for deck, course in db.execute(
        select(FlashcardDeck, Course)
        .join(Course, FlashcardDeck.course_id == Course.id)
        .where(Course.owner_id == user.id)
    ):
        materials.append(
            {
                "id": deck.id,
                "kind": deck.kind,
                "title": deck.topic,
                "topic": deck.topic,
                "cards": json.loads(deck.cards_json),
                "createdAt": deck.created_at.isoformat(),
                "courseId": course.id,
                "courseCode": course.code,
                "courseTitle": course.title,
            }
        )
    for quiz, course in db.execute(
        select(Quiz, Course)
        .join(Course, Quiz.course_id == Course.id)
        .where(Course.owner_id == user.id)
    ):
        materials.append(
            {
                "id": quiz.id,
                "kind": "quiz",
                "title": quiz.title,
                "questions": json.loads(quiz.questions_json),
                "score": quiz.score,
                "result": json.loads(quiz.result_json) if quiz.result_json else None,
                "createdAt": quiz.created_at.isoformat(),
                "courseId": course.id,
                "courseCode": course.code,
                "courseTitle": course.title,
            }
        )
    return sorted(materials, key=lambda material: material["createdAt"], reverse=True)


@app.delete("/api/courses/{course_id}/study-materials/{kind}/{item_id}")
def delete_study_material(
    course_id: int,
    kind: str,
    item_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    course = _course(db, course_id, user.id)
    if kind in {"flashcards", "summary"}:
        material = db.scalar(
            select(FlashcardDeck).where(
                FlashcardDeck.id == item_id,
                FlashcardDeck.course_id == course.id,
                FlashcardDeck.kind == kind,
            )
        )
    elif kind == "quiz":
        material = db.scalar(
            select(Quiz).where(Quiz.id == item_id, Quiz.course_id == course.id)
        )
    else:
        raise HTTPException(status_code=404, detail="Study material not found")
    if material is None:
        raise HTTPException(status_code=404, detail="Study material not found")
    db.delete(material)
    db.commit()
    return {"deleted": True}


@app.post("/api/courses/{course_id}/flashcards")
def generate_flashcards(course_id: int, payload: StudySourcesInput | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    documents = _selected_study_documents(course, payload.document_ids if payload else None)
    sentences = _sentences(documents)
    if not sentences:
        raise HTTPException(status_code=422, detail="Upload readable notes before creating flashcards")
    (
        variation,
        previous_materials,
        variation_index,
        previous_questions,
        previous_answers,
    ) = _study_generation_context(db, course.id, "flashcards")
    topic = "Key ideas"
    cards: list[dict[str, Any]] = []
    if ai.groq_ready():
        schema = {
            "type": "object",
            "properties": {
                "topic": {"type": "string"},
                "cards": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "question": {"type": "string"},
                            "answer": {"type": "string"},
                            "keyPoints": {
                                "type": "array",
                                "items": {"type": "string"},
                            },
                        },
                        "required": ["question", "answer", "keyPoints"],
                    },
                },
            },
            "required": ["topic", "cards"],
        }
        try:
            prompt = (
                f"Create exactly {STUDY_SET_ITEM_COUNT} high-quality question-and-answer flashcards "
                "using only these course notes. Each card must test a different fact, definition, "
                "process, or relationship. Write each question as a specific, standalone exam question "
                "about the concept itself; never mention 'the note', 'the passage', or 'the source', and "
                "never quote or copy a whole source sentence into the question. The answer must directly "
                "answer its question with an accurate explanation, not simply repeat the question. Use at "
                "most two concise sentences and keep it under 280 characters. Add 2 or 3 short keyPoints "
                "bullets (each one clear fact or step, not a paragraph). Do not repeat a question or answer "
                "or invent information. Cover different parts of the notes and preserve important formulas "
                "and definitions.\n"
                f"Variation focus: {variation}\n"
                "Avoid repeating the wording or question angles from these previous saved sets where "
                f"possible:\n{previous_materials or 'No previous saved sets.'}\n\n"
                f"Course notes:\n{_study_source(documents)}"
            )
            generated = ai.generate_json(prompt, schema)
            generated_topic = generated.get("topic")
            if isinstance(generated_topic, str) and generated_topic.strip():
                topic = generated_topic.strip()[:160]
            cards = _valid_cards(
                generated,
                excluded_questions=previous_questions,
                excluded_answers=previous_answers,
                require_key_points=True,
            )
        except Exception:
            logger.exception("Groq flashcard generation failed for course %s", course.id)
        if len(cards) < STUDY_SET_ITEM_COUNT:
            try:
                existing_cards = json.dumps(cards, ensure_ascii=False)
                generated = ai.generate_json(
                    f"Create exactly {STUDY_SET_ITEM_COUNT - len(cards)} additional flashcards. "
                    "Every card must test a new fact or relationship not covered by these existing cards. "
                    "Ask specific, standalone questions about the concepts, not about 'the note' or "
                    "'the passage'; never copy a full source sentence into a question. Answers must "
                    f"directly answer the question. Do not repeat or paraphrase any of them: {existing_cards}\n\n"
                    f"Use this variation focus: {variation}\n"
                    "Avoid repeating these previous saved sets where possible:\n"
                    f"{previous_materials or 'No previous saved sets.'}\n\n"
                    f"Use only the course notes below:\n{_study_source(documents)}",
                    schema,
                )
                cards = _valid_cards({
                    "cards": [
                        *cards,
                        *_valid_cards(
                            generated,
                            excluded_questions=previous_questions,
                            excluded_answers=previous_answers,
                            require_key_points=True,
                        ),
                    ],
                })
            except Exception:
                logger.exception("Groq flashcard retry failed for course %s", course.id)
    if len(cards) < STUDY_SET_ITEM_COUNT:
        cards = _valid_cards({
            "cards": [
                *cards,
                *_fallback_flashcards(
                    sentences,
                    variation_index,
                    previous_questions,
                ),
            ],
        }, excluded_questions=previous_questions)
    if len(cards) != STUDY_SET_ITEM_COUNT:
        raise HTTPException(
            status_code=422,
            detail="Select notes with at least 10 distinct facts to generate 10 flashcards.",
        )
    deck = FlashcardDeck(
        course_id=course.id,
        topic=topic,
        cards_json=json.dumps(cards),
        kind="flashcards",
    )
    db.add(deck)
    db.commit()
    db.refresh(deck)
    return {
        "id": deck.id,
        "kind": deck.kind,
        "title": deck.topic,
        "topic": deck.topic,
        "cards": cards,
        "createdAt": deck.created_at.isoformat(),
    }


@app.post("/api/courses/{course_id}/quizzes")
def generate_quiz(course_id: int, payload: StudySourcesInput | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    documents = _selected_study_documents(course, payload.document_ids if payload else None)
    sentences = _sentences(documents)
    if not sentences:
        raise HTTPException(status_code=422, detail="Upload readable notes before creating a quiz")
    (
        variation,
        previous_materials,
        variation_index,
        previous_questions,
        previous_answers,
    ) = _study_generation_context(db, course.id, "quiz")
    title = "Course review"
    questions: list[dict[str, Any]] = []
    if ai.groq_ready():
        schema = {"type": "object", "properties": {"title": {"type": "string"}, "questions": {"type": "array", "items": {"type": "object", "properties": {"question": {"type": "string"}, "options": {"type": "array", "items": {"type": "string"}}, "correctIndex": {"type": "integer"}, "explanation": {"type": "string"}}, "required": ["question", "options", "correctIndex", "explanation"]}}}, "required": ["title", "questions"]}
        try:
            prompt = (
                f"Create exactly {STUDY_SET_ITEM_COUNT} high-quality multiple-choice questions using only these course notes. "
                "Choose a different learning target for every question; do not repeat a fact, question, "
                "question stem, or correct answer. Vary the kind of thinking tested (recall, explain a "
                "cause or result, compare related ideas, interpret a process, or apply a stated fact to a "
                "brief scenario) when the notes support it. Do not invent facts or scenarios that require "
                "outside knowledge. Avoid generic or repeated stems such as 'Which statement is supported "
                "by the notes?' and do not make near-duplicate questions by swapping a topic name. Give each "
                "question four distinct, plausible options, exactly one correct answer, a valid zero-based "
                "correctIndex, and a concise explanation grounded in the notes. Vary correct-answer "
                "positions. Cover different sections and concepts across the selected material.\n"
                f"Variation focus: {variation}\n"
                "Avoid repeating the wording, facts, or question angles in these previous saved quizzes "
                f"where possible:\n{previous_materials or 'No previous saved quizzes.'}\n\n"
                "Course notes:\n"
                f"{_study_source(documents)}"
            )
            generated = ai.generate_json(prompt, schema)
            generated_title = generated.get("title")
            if isinstance(generated_title, str) and generated_title.strip():
                title = generated_title.strip()[:160]
            questions = _valid_quiz_questions(
                generated,
                excluded_questions=previous_questions,
                excluded_answers=previous_answers,
            )
        except Exception:
            logger.exception("Groq quiz generation failed for course %s", course.id)
        if len(questions) < STUDY_SET_ITEM_COUNT:
            try:
                existing_questions = json.dumps(questions, ensure_ascii=False)
                generated = ai.generate_json(
                    f"Create exactly {STUDY_SET_ITEM_COUNT - len(questions)} additional multiple-choice "
                    "questions. Each must test a different fact not already tested by these questions. "
                    f"Do not repeat or paraphrase them: {existing_questions}\n\n"
                    f"Use this variation focus: {variation}\n"
                    "Avoid these previous saved quizzes where possible:\n"
                    f"{previous_materials or 'No previous saved quizzes.'}\n\n"
                    f"Use only the course notes below:\n{_study_source(documents)}",
                    schema,
                )
                questions = _valid_quiz_questions(
                    {
                        "questions": [
                            *questions,
                            *_valid_quiz_questions(
                                generated,
                                excluded_questions=previous_questions,
                                excluded_answers=previous_answers,
                            ),
                        ],
                    },
                    excluded_questions=previous_questions,
                    excluded_answers=previous_answers,
                )
            except Exception:
                logger.exception("Groq quiz retry failed for course %s", course.id)
    if len(questions) < STUDY_SET_ITEM_COUNT:
        questions = _valid_quiz_questions({
            "questions": [
                *questions,
                *_fallback_quiz_questions(
                    sentences,
                    variation_index,
                    previous_questions,
                ),
            ],
        }, excluded_questions=previous_questions)
    if len(questions) != STUDY_SET_ITEM_COUNT:
        raise HTTPException(
            status_code=422,
            detail="Select notes with at least 10 distinct facts to generate a 10-question quiz.",
        )
    quiz = Quiz(course_id=course.id, title=title, questions_json=json.dumps(questions))
    db.add(quiz)
    db.commit()
    db.refresh(quiz)
    return {
        "id": quiz.id,
        "kind": "quiz",
        "title": quiz.title,
        "questions": questions,
        "score": quiz.score,
        "createdAt": quiz.created_at.isoformat(),
    }


@app.post("/api/quizzes/{quiz_id}/submit")
def submit_quiz(quiz_id: int, payload: QuizSubmission, user: User = Depends(current_user), db: Session = Depends(get_db)):
    quiz = db.scalar(select(Quiz).join(Course).where(Quiz.id == quiz_id, Course.owner_id == user.id))
    if quiz is None:
        raise HTTPException(status_code=404, detail="Quiz not found")
    questions = json.loads(quiz.questions_json)
    if len(payload.answers) != len(questions):
        raise HTTPException(status_code=422, detail="Submit one answer for each question")
    if any(answer < -1 or answer >= len(question["options"]) for answer, question in zip(payload.answers, questions)):
        raise HTTPException(status_code=422, detail="An answer selection is invalid")
    correct = sum(answer == question["correctIndex"] for answer, question in zip(payload.answers, questions))
    quiz.score = correct * 100 / len(questions) if questions else 0
    results = [{"isCorrect": answer == question["correctIndex"], "correctIndex": question["correctIndex"], "explanation": question["explanation"]} for answer, question in zip(payload.answers, questions)]
    result = {
        "score": quiz.score,
        "correct": correct,
        "total": len(questions),
        "answers": payload.answers,
        "results": results,
    }
    quiz.result_json = json.dumps(result)
    db.commit()
    return result


@app.post("/api/courses/{course_id}/summary")
def generate_summary(course_id: int, payload: StudySourcesInput | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    documents = _selected_study_documents(course, payload.document_ids if payload else None)
    sentences = _sentences(documents)
    if not sentences:
        raise HTTPException(status_code=422, detail="Upload readable notes before creating key takeaways")
    variation, previous_materials, variation_index, _, previous_answers = (
        _study_generation_context(db, course.id, "summary")
    )
    cards: list[dict[str, Any]] = []
    if ai.groq_ready():
        schema = {
            "type": "object",
            "properties": {
                "takeaways": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "heading": {"type": "string"},
                            "summary": {"type": "string"},
                            "keyPoints": {
                                "type": "array",
                                "items": {"type": "string"},
                            },
                        },
                        "required": ["heading", "summary", "keyPoints"],
                    },
                },
            },
            "required": ["takeaways"],
        }
        try:
            source_chunks = _study_source_chunks(documents)
            if len(source_chunks) <= 2:
                source_text = "\n\n".join(source_chunks)
                prompt = (
                    "Summarize the entire selected material as exam-ready key takeaways. Cover the "
                    "important ideas across every included document, prioritizing core concepts, "
                    "definitions, processes, cause-and-effect links, comparisons, formulas, examples, "
                    "and important exceptions. Return up to 12 distinct takeaways with enough coverage "
                    "for a student to review the material. Every item must have a short descriptive "
                    "heading (2-8 words), a concise summary of at most 2 sentences and 240 characters, "
                    "and 2-3 short keyPoints bullets. Keep each bullet to one idea and under 120 "
                    "characters. Split unrelated concepts into separate takeaways. Exclude slide "
                    "numbers, course codes, instructor names, learning-objective boilerplate, agenda "
                    "or navigation text unless those details are actual course content. Do not copy "
                    "whole paragraphs or invent facts.\n"
                    f"Variation focus: {variation}\n"
                    "Avoid repeating these previous takeaways and approaches where possible:\n"
                    f"{previous_materials or 'No previous saved takeaways.'}\n\n"
                    f"{source_text}"
                )
                generated = ai.generate_json(prompt, schema)
                takeaways = _valid_takeaways(generated, excluded=previous_answers)
            else:
                takeaways = []
                for index, source_chunk in enumerate(source_chunks, start=1):
                    prompt = (
                        f"Create up to 6 important study takeaways from section {index} of "
                        f"{len(source_chunks)} in the selected material. Cover the distinct key ideas, "
                        "definitions, processes, relationships, formulas, examples, and details worth "
                        "remembering from this section. Every item must have a descriptive heading of "
                        "2-8 words, a summary of at most 2 sentences and 240 characters, and 2-3 short "
                        "keyPoints bullets (one idea per bullet, under 120 characters each). Exclude "
                        "slide numbers, course codes, instructor names, learning-objective boilerplate, "
                        "and navigation text. Do not repeat ideas or introduce facts not in this section.\n"
                        f"Variation focus: {variation}\n"
                        "Avoid repeating these previous takeaways and approaches where possible:\n"
                        f"{previous_materials or 'No previous saved takeaways.'}\n\n"
                        f"{source_chunk}"
                    )
                    generated = ai.generate_json(prompt, schema)
                    takeaways.extend(
                        _valid_takeaways(generated, limit=6, excluded=previous_answers)
                    )
                takeaways = _valid_takeaways(
                    {"takeaways": takeaways},
                    limit=None,
                    excluded=previous_answers,
                )
            cards = [
                {
                    "question": "Key takeaway",
                    "answer": item["summary"],
                    "heading": item["heading"],
                    "keyPoints": item["keyPoints"],
                }
                for item in takeaways
            ]
        except Exception:
            logger.exception("Groq summary generation failed for course %s", course.id)
    if not cards:
        cards = [
            _fallback_takeaway_card(sentence, index)
            for index, sentence in enumerate(
                _fallback_takeaways(
                    sentences,
                    variation_index=variation_index,
                )
            )
        ]
    title = f"{course.code} key takeaways"
    deck = FlashcardDeck(
        course_id=course.id,
        topic=title,
        cards_json=json.dumps(cards),
        kind="summary",
    )
    db.add(deck)
    db.commit()
    db.refresh(deck)
    return {
        "id": deck.id,
        "kind": deck.kind,
        "title": deck.topic,
        "cards": cards,
        "createdAt": deck.created_at.isoformat(),
    }


def _syllabus_deadlines(text: str) -> list[dict[str, str]]:
    if ai.groq_ready():
        schema = {"type": "object", "properties": {"deadlines": {"type": "array", "items": {"type": "object", "properties": {"title": {"type": "string"}, "dueDate": {"type": "string"}}, "required": ["title", "dueDate"]}}}, "required": ["deadlines"]}
        try:
            result = ai.generate_json(f"Extract only explicit assignment, quiz, project, and exam deadlines from this syllabus. Preserve their stated dates; do not infer or invent any. Return dates as ISO-8601. Today is {date.today().isoformat()}.\n\n{text[:50000]}", schema)
            items = result.get("deadlines", [])
            deadlines = []
            if isinstance(items, list):
                for item in items:
                    if not isinstance(item, dict) or not isinstance(item.get("title"), str) or not isinstance(item.get("dueDate"), str):
                        continue
                    try:
                        due = datetime.fromisoformat(item["dueDate"].replace("Z", "+00:00"))
                    except ValueError:
                        continue
                    if due.date() >= date.today():
                        deadlines.append({"title": item["title"].strip()[:240], "dueDate": due.replace(tzinfo=None).isoformat()})
            return deadlines
        except Exception:
            logger.exception("Groq syllabus extraction failed; using explicit-date parser")
    return extract_deadlines(text)


@app.post("/api/courses/{course_id}/syllabus", status_code=201)
async def upload_syllabus(course_id: int, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    data = await file.read(20 * 1024 * 1024 + 1)
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="File must be 20 MB or smaller")
    pages = _extract(file.filename or "syllabus.pdf", data)
    text = "\n".join(page_text for _, page_text in pages).strip()
    if not text:
        raise HTTPException(status_code=422, detail="No readable syllabus text found")
    document = CourseDocument(course_id=course.id, file_name=Path(file.filename or "syllabus.pdf").name, content=text, pages_json=json.dumps(pages))
    db.add(document)
    db.flush()
    if ai.vector_ready():
        try:
            ai.index_chunks(user.id, course.id, document.id, document.file_name, _chunks(pages))
        except Exception:
            logger.exception("Could not index syllabus %s", document.id)

    deadlines = _syllabus_deadlines(text)
    created: list[Task] = []
    for item in deadlines:
        due_date = datetime.fromisoformat(item["dueDate"])
        exists = db.scalar(select(Task.id).where(Task.owner_id == user.id, Task.course_id == course.id, Task.title == item["title"], Task.due_date == due_date))
        if exists is None:
            task = Task(owner_id=user.id, course_id=course.id, title=item["title"], due_date=due_date, status="TODO", priority="HIGH")
            db.add(task)
            created.append(task)
    db.commit()
    return {"documentId": document.id, "fileName": document.file_name, "deadlinesFound": len(deadlines), "tasksCreated": [_task_json(task) for task in created]}


@app.post("/api/plans", status_code=201)
def create_study_plan(payload: PlanInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, payload.course_id, user.id)
    today = date.today()
    days_until_exam = (payload.exam_date - today).days
    if days_until_exam < 1 or days_until_exam > 180:
        raise HTTPException(status_code=422, detail="Choose an exam date between tomorrow and 180 days from now")
    average_score = db.scalar(select(func.avg(Quiz.score)).where(Quiz.course_id == course.id, Quiz.score.is_not(None)))
    sessions_per_day = max(1, min(6, round(payload.hours_per_day * 2)))
    if average_score is not None and average_score < 65:
        sessions_per_day = min(6, sessions_per_day + 1)
    elif average_score is not None and average_score >= 85:
        sessions_per_day = max(1, sessions_per_day - 1)
    existing_tasks = list(db.scalars(select(Task).where(Task.owner_id == user.id, Task.status != "COMPLETED", Task.due_date <= datetime.combine(payload.exam_date, time.max))))
    topics = split_topics([document.content for document in course.documents]) or [f"{course.code}: {course.title}"]
    plan_tasks: list[Task] = []
    for day_index in range(days_until_exam):
        study_day = today + timedelta(days=day_index)
        due_workload = sum(task.due_date.date() == study_day for task in existing_tasks)
        daily_sessions = max(1, sessions_per_day - min(2, due_workload))
        for session_index in range(daily_sessions):
            topic = topics[(day_index * daily_sessions + session_index) % len(topics)]
            title = f"[Plan] Review: {topic[:180]}"
            if day_index == days_until_exam - 1 and session_index == daily_sessions - 1:
                title = f"[Plan] Final review for {course.code}"
            task = Task(owner_id=user.id, course_id=course.id, title=title[:240], due_date=datetime.combine(study_day, time(hour=17 + session_index)), status="TODO", priority="HIGH" if average_score is not None and average_score < 65 else "MEDIUM")
            db.add(task)
            plan_tasks.append(task)
    db.commit()
    return {"courseId": course.id, "examDate": payload.exam_date.isoformat(), "hoursPerDay": payload.hours_per_day, "baselineQuizScore": round(average_score, 1) if average_score is not None else None, "tasks": [_task_json(task) for task in plan_tasks]}


@app.delete("/api/plans/{course_id}")
def delete_study_plan(course_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    course = _course(db, course_id, user.id)
    plan_tasks = list(
        db.scalars(
            select(Task).where(
                Task.owner_id == user.id,
                Task.course_id == course.id,
                Task.title.like("[Plan]%"),
            )
        )
    )
    for task in plan_tasks:
        db.delete(task)
    db.commit()
    return {"deleted": len(plan_tasks)}


@app.get("/api/analytics")
def analytics(user: User = Depends(current_user), db: Session = Depends(get_db)):
    courses = list(db.scalars(select(Course).where(Course.owner_id == user.id).order_by(Course.title)))
    sessions = list(db.scalars(select(StudySession).where(StudySession.owner_id == user.id)))
    score_rows = db.execute(select(Quiz.course_id, Quiz.score).join(Course).where(Course.owner_id == user.id, Quiz.score.is_not(None))).all()
    scores_by_course: dict[int, list[float]] = {}
    for course_id, score in score_rows:
        scores_by_course.setdefault(course_id, []).append(float(score))
    course_stats = []
    for course in courses:
        scores = scores_by_course.get(course.id, [])
        minutes = sum(session.minutes for session in sessions if session.course_id == course.id)
        course_stats.append({"id": course.id, "code": course.code, "title": course.title, "averageScore": round(sum(scores) / len(scores), 1) if scores else None, "quizAttempts": len(scores), "studyMinutes": minutes})
    today = date.today()
    studied_days = {session.studied_at.date() for session in sessions}
    streak_anchor = today if today in studied_days else today - timedelta(days=1)
    streak = 0
    while streak_anchor - timedelta(days=streak) in studied_days:
        streak += 1
    daily = []
    for day_offset in range(6, -1, -1):
        day = today - timedelta(days=day_offset)
        daily.append({"date": day.isoformat(), "minutes": sum(session.minutes for session in sessions if session.studied_at.date() == day)})
    return {"courses": course_stats, "streakDays": streak, "studyMinutesTotal": sum(session.minutes for session in sessions), "studyMinutesWeek": sum(item["minutes"] for item in daily), "dailyStudy": daily}


@app.get("/api/reminders")
def get_reminders(
    utc_offset_minutes: int = Query(default=0, ge=-720, le=840),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    local_timezone = timezone(timedelta(minutes=utc_offset_minutes))
    now_utc = datetime.now(timezone.utc)
    today = now_utc.astimezone(local_timezone).date()
    now_utc_naive = now_utc.replace(tzinfo=None)
    week_start = datetime.combine(
        today - timedelta(days=6),
        time.min,
        tzinfo=local_timezone,
    ).astimezone(timezone.utc).replace(tzinfo=None)

    def as_local(value: datetime) -> datetime:
        aware_value = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return aware_value.astimezone(local_timezone)

    deadlines = []
    for task in db.scalars(
        select(Task).where(Task.owner_id == user.id, Task.status != "COMPLETED")
    ):
        days_until = (as_local(task.due_date).date() - today).days
        if days_until <= 7:
            deadlines.append({
                "id": task.id,
                "title": task.title,
                "daysUntil": days_until,
                "priority": task.priority,
            })
    deadlines.sort(key=lambda item: (item["daysUntil"], item["title"].casefold()))

    recent_sessions = list(db.scalars(
        select(StudySession).where(
            StudySession.owner_id == user.id,
            StudySession.studied_at >= week_start,
            StudySession.studied_at <= now_utc_naive,
        )
    ))
    minutes_today = sum(
        session.minutes
        for session in recent_sessions
        if as_local(session.studied_at).date() == today
    )
    minutes_this_week = sum(session.minutes for session in recent_sessions)
    latest_study = db.scalar(
        select(StudySession.studied_at)
        .where(StudySession.owner_id == user.id)
        .order_by(StudySession.studied_at.desc())
        .limit(1)
    )
    days_since_last_study = (
        (today - as_local(latest_study).date()).days if latest_study else None
    )

    study_reminder = None
    daily_goal_minutes = 30
    if minutes_today < daily_goal_minutes:
        if minutes_today == 0:
            fallback_message = (
                "No study time is logged today. Try one focused 25-minute session to get started."
            )
        else:
            fallback_message = (
                f"You've logged {minutes_today} minutes today. Try a focused session to reach "
                f"your {daily_goal_minutes}-minute daily goal."
            )
        message = fallback_message
        ai_generated = False
        if ai.groq_ready():
            schema = {
                "type": "object",
                "properties": {"message": {"type": "string"}},
                "required": ["message"],
            }
            prompt = (
                "Write one short, supportive, non-judgmental study reminder for a university "
                "student. Use only these anonymized activity totals; do not invent deadlines, "
                "courses, or personal details. Suggest a small next step, ideally a focused "
                "25-minute session. Keep it under 35 words.\n"
                f"Minutes studied today: {minutes_today} of {daily_goal_minutes}.\n"
                f"Minutes studied in the last seven days: {minutes_this_week}.\n"
                f"Days since last logged study: "
                f"{days_since_last_study if days_since_last_study is not None else 'no study logged yet'}.\n"
                f"Upcoming or overdue deadlines: {len(deadlines)}."
            )
            try:
                suggestion = ai.generate_json(prompt, schema).get("message")
                if isinstance(suggestion, str) and suggestion.strip():
                    message = " ".join(suggestion.split())[:280]
                    ai_generated = True
            except Exception:
                logger.exception("AI study reminder generation failed for user %s", user.id)
        study_reminder = {
            "minutesToday": minutes_today,
            "minutesThisWeek": minutes_this_week,
            "dailyGoalMinutes": daily_goal_minutes,
            "daysSinceLastStudy": days_since_last_study,
            "message": message,
            "aiGenerated": ai_generated,
        }

    return {"deadlines": deadlines, "studyReminder": study_reminder}


@app.post("/api/study-sessions", status_code=201)
def create_study_session(payload: StudyInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if payload.course_id is not None:
        _course(db, payload.course_id, user.id)
    session = StudySession(owner_id=user.id, course_id=payload.course_id, minutes=payload.minutes)
    db.add(session)
    db.commit()
    db.refresh(session)
    return {"id": session.id, "minutes": session.minutes, "studiedAt": session.studied_at.isoformat()}
