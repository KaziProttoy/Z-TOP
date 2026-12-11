"use client";

import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Camera,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  Globe2,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Maximize2,
  Minimize2,
  Moon,
  MessageSquareText,
  Menu,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Send,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import Image from "next/image";
import dynamic from "next/dynamic";
import {
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { api, apiFile } from '@/lib/api';
import type { Analytics, Asset, Citation, ClassRoutine, Course, Data, Doc, Message, OriginalFile, QuizResult, ReaderMaterial, StudentProfile, Task, User, View } from '@/lib/types';

const nav: { label: View; icon: typeof LayoutDashboard }[] = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Courses", icon: BookOpen },
  { label: "Course Notes", icon: FileText },
  { label: "Z-Chat", icon: MessageSquareText },
  { label: "Z-Study", icon: Sparkles },
  { label: "Planner", icon: CalendarDays },
  { label: "Progress", icon: BarChart3 },
];
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const sortClassRoutines = (routines: ClassRoutine[]) =>
  [...routines].sort(
    (left, right) =>
      left.weekday - right.weekday ||
      left.startTime.localeCompare(right.startTime),
  );
const semesterCoursePalette = ["#075b5a", "#2b3e84", "#b94f2f", "#285c42"];
const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
const formatDuration = (totalSeconds: number) => {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
};
const greetingForHour = (hour: number) => {
  if (hour < 5 || hour >= 21) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};
const displayAssistantText = (text: string) =>
  text.replace(/^\s*\*{0,2}Answer:\*{0,2}\s*/i, "").replace(/\*\*/g, "");
const DOCUMENT_FILE_ACCEPT =
  ".pdf,.doc,.docx,.pptx,.ppt,.xlsx,.xls,.csv,.odt,.odp,.ods,.html,.htm,.rtf,.txt,.md,.png,.jpg,.jpeg,.gif,.webp,.bmp,.adoc,.bat,.c,.cc,.cfg,.conf,.cpp,.cs,.css,.go,.h,.ini,.java,.js,.jsx,.log,.php,.properties,.py,.rb,.rs,.sass,.scss,.sh,.sql,.tex,.toml,.ts,.tsx,.xml,.yaml,.yml,.ps1,.rst,.less,.json,.ipynb";
const PptxPresentationViewer = dynamic(
  () =>
    import("pptx-wasm/react").then((module) => module.PresentationViewer),
  {
    ssr: false,
    loading: () => <div className="reader-pptx-loading">Loading slide preview…</div>,
  },
);

type ChatSessionSummary = {
  id: number;
  title: string;
  courseId: number | null;
  updatedAt: string;
};

type ClassRoutineDayDraft = {
  startTime: string;
  endTime: string;
  location: string;
};

type SavedStudyMaterial = Asset & {
  id: number;
  kind: "flashcards" | "quiz" | "summary";
  title: string;
  createdAt: string;
  courseId: number;
  courseCode: string;
  courseTitle: string;
};

type ReminderData = {
  deadlines: {
    id: number;
    title: string;
    daysUntil: number;
    priority: string;
  }[];
  studyReminder: {
    minutesToday: number;
    minutesThisWeek: number;
    dailyGoalMinutes: number;
    daysSinceLastStudy: number | null;
    message: string;
    aiGenerated: boolean;
  } | null;
};

type ReaderResizeDirection = "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";

type ReaderResizeFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type ReaderResizeDrag = {
  direction: ReaderResizeDirection;
  pointerId: number;
  startX: number;
  startY: number;
  frame: ReaderResizeFrame;
};

export default function Home() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [ready, setReady] = useState(false);
  const [darkMode, setDarkMode] = useState(() =>
    typeof window !== "undefined" && localStorage.getItem("z-top-dark-mode") === "true",
  );
  const brandLogo = darkMode ? "/z-top-logo-night.png" : "/z-top-logo-day.png";
  const [liveTime, setLiveTime] = useState("");
  const [view, setView] = useState<View>("Overview");
  const [sidebarOpen, setSidebarOpen] = useState<boolean | null>(null);
  const sidebarIsOpen = sidebarOpen ?? view === "Overview";
  const [courseId, setCourseId] = useState<number | "">("");
  const [courseDetailId, setCourseDetailId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const profilePanelRef = useRef<HTMLDivElement>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [reminders, setReminders] = useState<ReminderData | null>(null);
  const [reminderLoading, setReminderLoading] = useState(false);
  const [reminderError, setReminderError] = useState("");
  const [remindersFetchedAt, setRemindersFetchedAt] = useState(0);
  const notificationPanelRef = useRef<HTMLDivElement>(null);
  const reminderRequestId = useRef(0);
  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null);
  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string | null>(null);
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profilePhotoSaving, setProfilePhotoSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authMode, setAuthMode] = useState<"register" | "login">("login");
  const [signupFirstName, setSignupFirstName] = useState("");
  const [signupLastName, setSignupLastName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState<"male" | "female" | "">("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [readerMaterial, setReaderMaterial] = useState<ReaderMaterial | null>(null);
  const [readerOriginalUrl, setReaderOriginalUrl] = useState<string | null>(null);
  const [readerOriginalType, setReaderOriginalType] = useState("");
  const [readerElapsedSeconds, setReaderElapsedSeconds] = useState(0);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerIsFullscreen, setReaderIsFullscreen] = useState(false);
  const [readerResizeFrame, setReaderResizeFrame] = useState<ReaderResizeFrame | null>(null);
  const [readerResizeDrag, setReaderResizeDrag] = useState<ReaderResizeDrag | null>(null);
  const [readerPptxSlide, setReaderPptxSlide] = useState(0);
  const [readerPptxSlideCount, setReaderPptxSlideCount] = useState(0);
  const [readerPptxError, setReaderPptxError] = useState("");
  const [deletingDocumentId, setDeletingDocumentId] = useState<number | null>(null);
  const [deletingCourseId, setDeletingCourseId] = useState<number | null>(null);
  const [deletingTaskId, setDeletingTaskId] = useState<number | null>(null);
  const [deletingPlanCourseId, setDeletingPlanCourseId] = useState<number | null>(null);
  const [planCourseToRemove, setPlanCourseToRemove] = useState<number | "">("");
  const readerModalRef = useRef<HTMLElement>(null);
  const docxPreviewRef = useRef<HTMLDivElement>(null);
  const [courseModal, setCourseModal] = useState(false);
  const [courseCode, setCourseCode] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [courseNotesSearch, setCourseNotesSearch] = useState("");
  const [noteUploadOpen, setNoteUploadOpen] = useState(false);
  const [noteUploadCourseId, setNoteUploadCourseId] = useState<number | "">("");
  const [noteUploadFile, setNoteUploadFile] = useState<File | null>(null);
  const [taskModal, setTaskModal] = useState(false);
  const [planModal, setPlanModal] = useState(false);
  const [classRoutineManagerOpen, setClassRoutineManagerOpen] = useState(false);
  const [classRoutineEditorOpen, setClassRoutineEditorOpen] = useState(false);
  const [classRoutineEditing, setClassRoutineEditing] = useState<ClassRoutine | null>(null);
  const [classRoutines, setClassRoutines] = useState<ClassRoutine[]>([]);
  const [classRoutineLoading, setClassRoutineLoading] = useState(false);
  const [classRoutineError, setClassRoutineError] = useState("");
  const [classRoutineSaving, setClassRoutineSaving] = useState(false);
  const [deletingClassRoutineId, setDeletingClassRoutineId] = useState<number | null>(null);
  const [classRoutineCourseId, setClassRoutineCourseId] = useState<number | "">("");
  const [classRoutineWeekday, setClassRoutineWeekday] = useState(0);
  const [classRoutineStartTime, setClassRoutineStartTime] = useState("");
  const [classRoutineEndTime, setClassRoutineEndTime] = useState("");
  const [classRoutineLocation, setClassRoutineLocation] = useState("");
  const [classRoutineSelectedDays, setClassRoutineSelectedDays] = useState<number[]>([]);
  const [classRoutineDayDetails, setClassRoutineDayDetails] = useState<
    Record<number, ClassRoutineDayDraft>
  >({});
  const [taskTitle, setTaskTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [examDate, setExamDate] = useState("");
  const [hoursPerDay, setHoursPerDay] = useState("1.5");
  const [question, setQuestion] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatAttachment, setChatAttachment] = useState<File | null>(null);
  const chatAttachmentInputRef = useRef<HTMLInputElement>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatSessionId, setChatSessionId] = useState<number | null>(null);
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const [chatHistoryLoading, setChatHistoryLoading] = useState(false);
  const [deletingChatId, setDeletingChatId] = useState<number | null>(null);
  const [chatCourseId, setChatCourseId] = useState<number | "">("");
  const [chatDocumentSelection, setChatDocumentSelection] = useState<{
    courseId: number;
    documentIds: number[];
  } | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [asset, setAsset] = useState<Asset | null>(null);
  const [clearedStudyView, setClearedStudyView] = useState<{
    courseId: number | "";
    mode: "flashcards" | "quiz" | "summary";
  } | null>(null);
  const [studyMaterials, setStudyMaterials] = useState<SavedStudyMaterial[]>([]);
  const [studyMaterialsLoadedToken, setStudyMaterialsLoadedToken] = useState("");
  const [deletingStudyMaterialKey, setDeletingStudyMaterialKey] = useState<string | null>(null);
  const [studyMode, setStudyMode] = useState<"flashcards" | "quiz" | "summary">(
    "flashcards",
  );
  const visibleStudyMaterials = studyMaterials;
  const studyMaterialsLoading = Boolean(
    token && studyMaterialsLoadedToken !== token,
  );
  const activeAsset =
    clearedStudyView?.courseId === courseId && clearedStudyView.mode === studyMode
      ? null
      : visibleStudyMaterials.find(
          (material) => material.id === asset?.id && material.kind === asset.kind,
        ) ??
        visibleStudyMaterials.find((material) => material.kind === studyMode) ??
        null;
  const newStudySetLabel =
    studyMode === "quiz"
      ? "New quiz"
      : studyMode === "summary"
        ? "New takeaways"
        : "New flashcards";
  const [studyDocumentSelection, setStudyDocumentSelection] = useState<{
    courseId: number;
    documentIds: number[];
  } | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
  const [plannerDropTarget, setPlannerDropTarget] = useState<Task["status"] | null>(null);
  const [plannerCourseFilter, setPlannerCourseFilter] = useState<number | "all">("all");
  const [plannerSearch, setPlannerSearch] = useState("");
  const [plannerLayout, setPlannerLayout] = useState<"board" | "timeline">("board");
  const [plannerSyncState, setPlannerSyncState] = useState<"idle" | "checking" | "online" | "offline">("idle");
  const [plannerSyncMessage, setPlannerSyncMessage] = useState("");

  useEffect(() => {
    localStorage.setItem("z-top-dark-mode", String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setLiveTime(new Date().toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const loadAnalytics = useCallback(async (authToken = token) => {
    setAnalyticsLoading(true);
    try {
      setAnalytics(await api<Analytics>("/api/analytics", authToken));
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request could not be completed.",
      );
    } finally {
      setAnalyticsLoading(false);
    }
  }, [token]);

  const loadReminders = useCallback(async () => {
    if (!token) return;
    const requestId = ++reminderRequestId.current;
    setReminderLoading(true);
    setReminderError("");
    try {
      const offsetMinutes = -new Date().getTimezoneOffset();
      const result = await api<ReminderData>(
        `/api/reminders?utc_offset_minutes=${offsetMinutes}`,
        token,
      );
      if (requestId !== reminderRequestId.current) return;
      setReminders(result);
      setRemindersFetchedAt(Date.now());
    } catch (reason) {
      if (requestId === reminderRequestId.current) {
        setReminderError(
          reason instanceof Error ? reason.message : "Could not load reminders.",
        );
      }
    } finally {
      if (requestId === reminderRequestId.current) setReminderLoading(false);
    }
  }, [token]);

  function resetReminders() {
    reminderRequestId.current += 1;
    setReminders(null);
    setRemindersFetchedAt(0);
    setReminderError("");
    setReminderLoading(false);
    setNotificationsOpen(false);
  }

  useEffect(() => {
    localStorage.setItem("z-top-dark-mode", String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setLiveTime(new Date().toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  async function refresh(authToken = token) {
    const result = await api<Data>("/api/dashboard", authToken);
    setData(result);
    if (result.courses.length && !courseId) setCourseId(result.courses[0].id);
    if (view === "Overview" || view === "Progress") {
      void loadAnalytics(authToken);
    }
  }

  useEffect(() => {
    Promise.resolve()
      .then(() => {
        const saved = localStorage.getItem("z-top-token") || sessionStorage.getItem("z-top-token");
        if (!saved) return null;
        setToken(saved);
        return Promise.all([
          api<User>("/api/auth/me", saved),
          api<Data>("/api/dashboard", saved),
        ]).then(([profile, dashboard]) => ({
          profile,
          dashboard,
          authToken: saved,
        }));
      })
      .then((result) => {
        if (result) {
          const { profile, dashboard, authToken } = result;
          setUser(profile);
          setData(dashboard);
          if (dashboard.courses.length) setCourseId(dashboard.courses[0].id);
          setAnalyticsLoading(true);
          void api<Analytics>("/api/analytics", authToken)
            .then(setAnalytics)
            .catch((reason: unknown) => {
              setError(
                reason instanceof Error
                  ? reason.message
                  : "The request could not be completed.",
              );
            })
            .finally(() => setAnalyticsLoading(false));
        }
      })
      .catch(() => {
        localStorage.removeItem("z-top-token");
        sessionStorage.removeItem("z-top-token");
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!token || !user) return;

    let cancelled = false;
    const loadSavedChats = async () => {
      setChatHistoryLoading(true);
      try {
        const sessions = await api<ChatSessionSummary[]>("/api/general-chats", token);
        if (cancelled) return;
        setChatSessions(sessions);
        const savedSessionId = Number(
          localStorage.getItem(`z-top-active-chat-${user.id}`),
        );
        const sessionId = sessions.some((session) => session.id === savedSessionId)
          ? savedSessionId
          : sessions[0]?.id;
        if (!sessionId) {
          setMessages([]);
          setChatSessionId(null);
          return;
        }
        const saved = await api<{
          id: number;
          courseId: number | null;
          messages: Message[];
        }>(`/api/general-chats/${sessionId}`, token);
        if (cancelled) return;
        setMessages(saved.messages);
        setChatSessionId(saved.id);
        setChatCourseId(saved.courseId ?? "");
        setChatDocumentSelection(null);
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not load saved chats.");
        }
      } finally {
        if (!cancelled) setChatHistoryLoading(false);
      }
    };
    void loadSavedChats();

    return () => {
      cancelled = true;
    };
  }, [token, user]);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    api<SavedStudyMaterial[]>("/api/study-materials", token)
      .then((materials) => {
        if (!cancelled) {
          setStudyMaterials(materials);
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setStudyMaterials([]);
          setError(reason instanceof Error ? reason.message : "Could not load saved study materials.");
        }
      })
      .finally(() => {
        if (!cancelled) setStudyMaterialsLoadedToken(token);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;

    let cancelled = false;
    const loadClassRoutines = async () => {
      setClassRoutineLoading(true);
      setClassRoutineError("");
      try {
        const routines = await api<ClassRoutine[]>("/api/class-routines", token);
        if (!cancelled) setClassRoutines(sortClassRoutines(routines));
      } catch (reason) {
        if (!cancelled) {
          setClassRoutines([]);
          setClassRoutineError(
            reason instanceof Error ? reason.message : "Could not load your class routine.",
          );
        }
      } finally {
        if (!cancelled) setClassRoutineLoading(false);
      }
    };
    void loadClassRoutines();

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!readerMaterial) return;
    const interval = window.setInterval(() => {
      setReaderElapsedSeconds((elapsed) => elapsed + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [readerMaterial]);

  useEffect(() => {
    const syncReaderFullscreen = () => {
      setReaderIsFullscreen(document.fullscreenElement === readerModalRef.current);
    };
    document.addEventListener("fullscreenchange", syncReaderFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncReaderFullscreen);
  }, []);

  useEffect(() => {
    if (!readerOriginalUrl || !readerOriginalType.includes("wordprocessingml.document")) return;
    const container = docxPreviewRef.current;
    if (!container) return;
    let cancelled = false;
    const renderDocx = async () => {
      try {
        const response = await fetch(readerOriginalUrl);
        const { renderAsync } = await import("docx-preview");
        if (!cancelled) await renderAsync(await response.blob(), container);
      } catch {
        if (!cancelled) setError("Could not preview this Word document.");
      }
    };
    void renderDocx();
    return () => {
      cancelled = true;
      container.replaceChildren();
    };
  }, [readerOriginalUrl, readerOriginalType]);

  useEffect(() => {
    if (!readerOriginalUrl) return;
    return () => URL.revokeObjectURL(readerOriginalUrl);
  }, [readerOriginalUrl]);

  useEffect(() => {
    if (!profilePhotoUrl) return;
    return () => URL.revokeObjectURL(profilePhotoUrl);
  }, [profilePhotoUrl]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const loadProfilePhoto = async () => {
      setProfilePhotoUrl(null);
      try {
        const profile = await api<StudentProfile>("/api/profile", token);
        if (cancelled) return;
        setStudentProfile(profile);
        if (!profile.photoAvailable) return;
        const photo = await apiFile("/api/profile/photo", token);
        if (cancelled) URL.revokeObjectURL(photo.url);
        else setProfilePhotoUrl(photo.url);
      } catch {
        return;
      }
    };
    void loadProfilePhoto();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!profileOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!profilePanelRef.current?.contains(event.target as Node))
        setProfileOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileOpen]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!notificationPanelRef.current?.contains(event.target as Node))
        setNotificationsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [notificationsOpen]);

  const fail = (reason: unknown) =>
    setError(
      reason instanceof Error
        ? reason.message
        : "The request could not be completed.",
    );

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ token: string; user: User }>(
        `/api/auth/${authMode === "register" ? "register" : "login"}`,
        "",
        {
          method: "POST",
          body: JSON.stringify(
            authMode === "register"
              ? {
                  first_name: signupFirstName,
                  last_name: signupLastName,
                  date_of_birth: dateOfBirth,
                  gender,
                  email,
                  password,
                }
              : { email, password },
          ),
        },
      );
      if (rememberMe) {
        localStorage.setItem("z-top-token", result.token);
        sessionStorage.removeItem("z-top-token");
      } else {
        sessionStorage.setItem("z-top-token", result.token);
        localStorage.removeItem("z-top-token");
      }
      resetReminders();
      setToken(result.token);
      setUser(result.user);
      await refresh(result.token);
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  async function addCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const course = await api<Course>("/api/courses", token, {
        method: "POST",
        body: JSON.stringify({ code: courseCode, title: courseTitle }),
      });
      setCourseId(course.id);
      setCourseDetailId(null);
      setCourseCode("");
      setCourseTitle("");
      setCourseModal(false);
      setNotice("Course added to your workspace.");
      await refresh();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  async function addTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/api/tasks", token, {
        method: "POST",
        body: JSON.stringify({
          title: taskTitle,
          due_date: new Date(dueDate).toISOString(),
          course_id: courseId || null,
        }),
      });
      setTaskTitle("");
      setDueDate("");
      setTaskModal(false);
      setNotice("Deadline added to your planner.");
      await refresh();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  function openClassRoutineManager() {
    setClassRoutineManagerOpen(true);
  }

  function openClassRoutineForm(routine?: ClassRoutine) {
    setClassRoutineManagerOpen(false);
    setClassRoutineEditing(routine ?? null);
    setClassRoutineSelectedDays([]);
    setClassRoutineDayDetails({});
    setClassRoutineError("");
    setClassRoutineCourseId(
      routine?.courseId ?? (courseId || courses[0]?.id || ""),
    );
    setClassRoutineWeekday(
      routine?.weekday ?? ((new Date().getDay() + 6) % 7),
    );
    setClassRoutineStartTime(routine?.startTime ?? "");
    setClassRoutineEndTime(routine?.endTime ?? "");
    setClassRoutineLocation(routine?.location ?? "");
    setClassRoutineEditorOpen(true);
  }

  function toggleClassRoutineDay(weekday: number, selected: boolean) {
    setClassRoutineSelectedDays((current) =>
      selected
        ? [...current, weekday].sort((left, right) => left - right)
        : current.filter((day) => day !== weekday),
    );
    if (selected) {
      setClassRoutineDayDetails((current) => ({
        ...current,
        [weekday]: current[weekday] ?? {
          startTime: "",
          endTime: "",
          location: "",
        },
      }));
    }
  }

  function updateClassRoutineDay(
    weekday: number,
    field: keyof ClassRoutineDayDraft,
    value: string,
  ) {
    setClassRoutineDayDetails((current) => ({
      ...current,
      [weekday]: {
        ...(current[weekday] ?? { startTime: "", endTime: "", location: "" }),
        [field]: value,
      },
    }));
  }

  async function saveClassRoutine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!classRoutineCourseId) return;
    if (!classRoutineEditing && !classRoutineSelectedDays.length) {
      setClassRoutineError("Select at least one class day.");
      return;
    }
    const wasEditing = Boolean(classRoutineEditing);
    setClassRoutineSaving(true);
    setClassRoutineError("");
    try {
      const saved = classRoutineEditing
        ? [
            await api<ClassRoutine>(
              `/api/class-routines/${classRoutineEditing.id}`,
              token,
              {
                method: "PATCH",
                body: JSON.stringify({
                  course_id: classRoutineCourseId,
                  weekday: classRoutineWeekday,
                  start_time: classRoutineStartTime,
                  end_time: classRoutineEndTime,
                  location: classRoutineLocation,
                }),
              },
            ),
          ]
        : await api<ClassRoutine[]>("/api/class-routines/batch", token, {
            method: "POST",
            body: JSON.stringify({
              course_id: classRoutineCourseId,
              entries: classRoutineSelectedDays.map((weekday) => ({
                weekday,
                start_time: classRoutineDayDetails[weekday].startTime,
                end_time: classRoutineDayDetails[weekday].endTime,
                location: classRoutineDayDetails[weekday].location,
              })),
            }),
          });
      setClassRoutines((current) =>
        sortClassRoutines([
          ...current.filter(
            (routine) => !saved.some((item) => item.id === routine.id),
          ),
          ...saved,
        ]),
      );
      setClassRoutineEditorOpen(false);
      setClassRoutineEditing(null);
      setClassRoutineSelectedDays([]);
      setClassRoutineDayDetails({});
      setClassRoutineManagerOpen(true);
      setNotice(
        wasEditing
          ? "Class routine updated."
          : `Class schedule added for ${classRoutineSelectedDays
            .map((weekday) => weekdays[weekday])
            .join(", ")}.`,
      );
    } catch (reason) {
      setClassRoutineError(
        reason instanceof Error ? reason.message : "The class schedule could not be saved.",
      );
      fail(reason);
    } finally {
      setClassRoutineSaving(false);
    }
  }

  async function removeClassRoutine(routine: ClassRoutine) {
    if (deletingClassRoutineId !== null) return;
    if (
      !window.confirm(
        `Remove ${routine.courseCode} from your weekly class routine?`,
      )
    ) {
      return;
    }
    setDeletingClassRoutineId(routine.id);
    try {
      await api(`/api/class-routines/${routine.id}`, token, {
        method: "DELETE",
      });
      setClassRoutines((current) =>
        current.filter((item) => item.id !== routine.id),
      );
      setNotice("Class removed from your weekly routine.");
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingClassRoutineId(null);
    }
  }

  async function checkPlannerSync() {
    setPlannerSyncState("checking");
    setPlannerSyncMessage("");
    try {
      const health = await api<{ status: string }>("/api/health", token);
      if (health.status !== "ok") throw new Error("The API returned an unhealthy status.");
      setPlannerSyncState("online");
      setPlannerSyncMessage("Backend is reachable. Planner changes sync with your account.");
    } catch (reason) {
      setPlannerSyncState("offline");
      setPlannerSyncMessage(
        reason instanceof Error
          ? `Backend unavailable: ${reason.message}`
          : "Could not check the backend status.",
      );
    }
  }

  async function moveTask(task: Task, status: Task["status"]) {
    try {
      await api(`/api/tasks/${task.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await refresh();
    } catch (reason) {
      fail(reason);
    }
  }

  async function removeTask(task: Task) {
    if (deletingTaskId !== null || deletingPlanCourseId !== null) return;
    if (!window.confirm(`Remove "${task.title}" from your planner? This cannot be undone.`)) return;
    setDeletingTaskId(task.id);
    setError("");
    try {
      await api(`/api/tasks/${task.id}`, token, { method: "DELETE" });
      await refresh();
      setNotice("Plan item removed from your planner.");
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingTaskId(null);
    }
  }

  async function removeCourse(course: Course) {
    if (deletingCourseId !== null) return;
    if (
      !window.confirm(
        `Delete ${course.code} - ${course.title}? This permanently removes its notes, flashcards, quizzes, and course chat history. Tasks and study sessions will be kept without this course. This cannot be undone.`,
      )
    ) {
      return;
    }
    setDeletingCourseId(course.id);
    setError("");
    try {
      await api(`/api/courses/${course.id}`, token, { method: "DELETE" });
      if (courseDetailId === course.id) setCourseDetailId(null);
      setStudyMaterials((materials) =>
        materials.filter((material) => material.courseId !== course.id),
      );
      if (courseId === course.id) {
        setCourseId(courses.find((item) => item.id !== course.id)?.id ?? "");
        setStudyDocumentSelection(null);
        setAsset(null);
      }
      if (chatCourseId === course.id) {
        setChatCourseId("");
        setChatDocumentSelection(null);
        startNewChat();
      }
      if (planCourseToRemove === course.id) setPlanCourseToRemove("");
      await refresh();
      setNotice(`${course.code} deleted. Related tasks and study sessions were kept.`);
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingCourseId(null);
    }
  }

  async function removeStudyPlan() {
    const selectedCourse = courses.find((item) => item.id === selectedPlanCourseId);
    if (!selectedCourse || deletingTaskId !== null || deletingPlanCourseId !== null) return;
    const planTaskCount = tasks.filter(
      (task) =>
        task.courseId === selectedCourse.id && task.title.startsWith("[Plan]"),
    ).length;
    if (!planTaskCount) return;
    if (
      !window.confirm(
        `Remove the generated plan for ${selectedCourse.code}? This will delete ${planTaskCount} plan items and cannot be undone.`,
      )
    ) {
      return;
    }
    setDeletingPlanCourseId(selectedCourse.id);
    setError("");
    try {
      const result = await api<{ deleted: number }>(
        `/api/plans/${selectedCourse.id}`,
        token,
        { method: "DELETE" },
      );
      await refresh();
      setNotice(
        `${result.deleted} plan item${result.deleted === 1 ? "" : "s"} removed for ${selectedCourse.code}.`,
      );
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingPlanCourseId(null);
    }
  }

  async function upload(
    file?: File,
    targetCourseId: number | "" = courseId,
  ): Promise<boolean> {
    if (!file || !targetCourseId) return false;
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    setError("");
    try {
      await api(`/api/courses/${targetCourseId}/documents`, token, {
        method: "POST",
        body: form,
      });
      setNotice(`${file.name} added to course materials.`);
      await refresh();
      return true;
    } catch (reason) {
      fail(reason);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function uploadNoteFromNotes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!noteUploadCourseId || !noteUploadFile) return;
    if (await upload(noteUploadFile, noteUploadCourseId)) {
      setNoteUploadOpen(false);
      setNoteUploadFile(null);
    }
  }

  function startNewChat() {
    setMessages([]);
    setChatSessionId(null);
    if (user) localStorage.removeItem(`z-top-active-chat-${user.id}`);
    setQuestion("");
    setChatAttachment(null);
  }

  async function loadChatSession(sessionId: number) {
    setChatHistoryLoading(true);
    setError("");
    try {
      const saved = await api<{
        id: number;
        courseId: number | null;
        messages: Message[];
      }>(`/api/general-chats/${sessionId}`, token);
      setMessages(saved.messages);
      setChatSessionId(saved.id);
      if (user) localStorage.setItem(`z-top-active-chat-${user.id}`, String(saved.id));
      setChatCourseId(saved.courseId ?? "");
      setChatDocumentSelection(null);
      setQuestion("");
      setChatAttachment(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load this saved chat.");
    } finally {
      setChatHistoryLoading(false);
    }
  }

  async function removeChatSession(session: ChatSessionSummary) {
    if (deletingChatId !== null || chatSending) return;
    if (!window.confirm(`Delete "${session.title}" and all of its messages? This cannot be undone.`)) return;
    setDeletingChatId(session.id);
    setError("");
    try {
      await api(`/api/general-chats/${session.id}`, token, { method: "DELETE" });
      setChatSessions((sessions) => sessions.filter((item) => item.id !== session.id));
      if (chatSessionId === session.id) startNewChat();
      setNotice("Saved chat deleted.");
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingChatId(null);
    }
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim() || chatSending) return;
    const text = question.trim();
    const selectedFile = chatAttachment;
    setQuestion("");
    setChatSending(true);
    setError("");
    setMessages((items) => [
      ...items,
      { role: "user", text, attachmentName: selectedFile?.name },
    ]);
    try {
      let attachment: { fileName: string; text: string; truncated: boolean } | null = null;
      if (selectedFile) {
        const form = new FormData();
        form.append("file", selectedFile);
        const extractedAttachment = await api<{
          fileName: string;
          text: string;
          truncated: boolean;
        }>("/api/chat-attachments", token, {
          method: "POST",
          body: form,
        });
        attachment = extractedAttachment;
        setMessages((items) =>
          items.map((message, index) =>
            index === items.length - 1 && message.role === "user"
              ? { ...message, attachmentTruncated: extractedAttachment.truncated }
              : message,
          ),
        );
      }
      let activeSessionId = chatSessionId;
      if (activeSessionId === null) {
        const session = await api<ChatSessionSummary>("/api/general-chats/sessions", token, {
          method: "POST",
          body: JSON.stringify({
            title: text.slice(0, 160),
            course_id: chatCourseId || null,
          }),
        });
        activeSessionId = session.id;
        setChatSessionId(session.id);
        if (user) localStorage.setItem(`z-top-active-chat-${user.id}`, String(session.id));
        setChatSessions((sessions) => [session, ...sessions.filter((item) => item.id !== session.id)]);
      }
      const result = await api<{
        sessionId: number;
        title: string;
        courseId: number | null;
        updatedAt: string;
        answer: string;
        citations: Citation[];
      }>("/api/general-chats", token, {
        method: "POST",
        body: JSON.stringify({
          question: text,
          course_id: chatCourseId || null,
          session_id: activeSessionId,
          document_ids: chatCourse?.documents.length ? effectiveChatDocumentIds : null,
          ...(attachment
            ? {
                attachment_name: attachment.fileName,
                attachment_text: attachment.text,
                attachment_truncated: attachment.truncated,
              }
            : {}),
        }),
      });
      setChatSessionId(result.sessionId);
      if (user) localStorage.setItem(`z-top-active-chat-${user.id}`, String(result.sessionId));
      setChatSessions((sessions) => [
        {
            id: result.sessionId,
            title: result.title,
            courseId: result.courseId,
            updatedAt: result.updatedAt,
        },
        ...sessions.filter((session) => session.id !== result.sessionId),
      ]);
      setMessages((items) => [
        ...items,
        { role: "assistant", text: result.answer, citations: result.citations },
      ]);
      if (selectedFile) setChatAttachment(null);
    } catch (reason) {
      setMessages((items) => [
        ...items,
        { role: "assistant", text: "Sorry, I couldn't finish that reply just now. Please try again in a moment." },
      ]);
      setError(reason instanceof Error ? reason.message : "Z-Chat is temporarily unavailable.");
    } finally {
      setChatSending(false);
    }
  }

  async function uploadSyllabus(file?: File) {
    if (!file || !courseId) return;
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    setError("");
    try {
      const result = await api<{
        deadlinesFound: number;
        tasksCreated: Task[];
      }>(`/api/courses/${courseId}/syllabus`, token, {
        method: "POST",
        body: form,
      });
      setNotice(
        `${result.tasksCreated.length} deadline${result.tasksCreated.length === 1 ? "" : "s"} added from ${file.name}.`,
      );
      await refresh();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  async function createStudyPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!courseId) return;
    setBusy(true);
    try {
      const result = await api<{
        tasks: Task[];
        baselineQuizScore: number | null;
      }>("/api/plans", token, {
        method: "POST",
        body: JSON.stringify({
          course_id: courseId,
          exam_date: examDate,
          hours_per_day: Number(hoursPerDay),
        }),
      });
      setPlanModal(false);
      setExamDate("");
      setPlanCourseToRemove(courseId);
      setNotice(
        `Study plan created with ${result.tasks.length} sessions${result.baselineQuizScore === null ? "." : `, adjusted for your ${result.baselineQuizScore}% quiz average.`}`,
      );
      await refresh();
      navigateToView("Planner");
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  function navigateToView(nextView: View) {
    setSidebarOpen(null);
    setView(nextView);
  }

  function openView(nextView: View) {
    navigateToView(nextView);
    if (nextView === "Courses") setCourseDetailId(null);
    if (nextView === "Progress" || nextView === "Overview") {
      void loadAnalytics();
    }
  }

  const recordCourseAccess = useCallback(async (courseId: number) => {
    try {
      const result = await api<{ lastAccessedAt: string }>(
        `/api/courses/${courseId}/access`,
        token,
        { method: "POST" },
      );
      setData((current) =>
        current
          ? {
              ...current,
              courses: current.courses.map((item) =>
                item.id === courseId
                  ? { ...item, lastAccessedAt: result.lastAccessedAt }
                  : item,
              ),
            }
          : current,
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request could not be completed.",
      );
    }
  }, [token]);

  async function generate() {
    if (!courseId || !selectedStudyDocumentIds.length) return;
    void recordCourseAccess(courseId);
    setBusy(true);
    setError("");
    try {
      const generated = await api<Omit<
        SavedStudyMaterial,
        "courseId" | "courseCode" | "courseTitle"
      >>(
        `/api/courses/${courseId}/${studyMode === "quiz" ? "quizzes" : studyMode}`,
        token,
        {
          method: "POST",
          body: JSON.stringify({ document_ids: selectedStudyDocumentIds }),
        },
      );
      const selectedCourse = courses.find((item) => item.id === courseId);
      const generatedMaterial: SavedStudyMaterial = {
        ...generated,
        courseId,
        courseCode: selectedCourse?.code ?? "",
        courseTitle: selectedCourse?.title ?? "",
      };
      setAsset(generatedMaterial);
      setClearedStudyView(null);
      setStudyMaterials((materials) => [
        generatedMaterial,
        ...materials.filter(
          (material) =>
            material.id !== generatedMaterial.id ||
            material.kind !== generatedMaterial.kind,
        ),
      ]);
      await refresh();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  }

  async function removeStudyMaterial(material: SavedStudyMaterial) {
    if (deletingStudyMaterialKey !== null) return;
    const quizScoreWarning = material.kind === "quiz" ? " and its quiz score" : "";
    if (
      !window.confirm(
        `Delete "${material.title}"${quizScoreWarning}? Only this set will be removed; other saved sets remain in history. This cannot be undone.`,
      )
    ) {
      return;
    }
    const key = `${material.kind}:${material.id}`;
    setDeletingStudyMaterialKey(key);
    setError("");
    try {
      await api(
        `/api/courses/${material.courseId}/study-materials/${material.kind}/${material.id}`,
        token,
        { method: "DELETE" },
      );
      const remaining = studyMaterials.filter(
        (item) => item.id !== material.id || item.kind !== material.kind,
      );
      setStudyMaterials(remaining);
      setAsset((current) =>
        current?.id === material.id && current.kind === material.kind
          ? remaining.find((item) => item.kind === studyMode) ?? null
          : current,
      );
      setNotice("Saved study material deleted.");
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingStudyMaterialKey(null);
    }
  }

  function startNewStudySet() {
    setClearedStudyView({ courseId, mode: studyMode });
    setAsset(null);
    const label =
      studyMode === "quiz"
        ? "Quiz"
        : studyMode === "summary"
          ? "Takeaways"
          : "Flashcards";
    setNotice(`${label} cleared from view. Saved study sets remain in history.`);
  }

  async function submitStudyQuiz(answers: number[]) {
    if (!activeAsset?.id) throw new Error("This quiz has not been saved yet.");
    const result = await api<QuizResult>(`/api/quizzes/${activeAsset.id}/submit`, token, {
      method: "POST",
      body: JSON.stringify({ answers }),
    });
    setStudyMaterials((materials) =>
      materials.map((material) =>
        material.kind === "quiz" && material.id === activeAsset.id
          ? { ...material, score: result.score, result }
          : material,
      ),
    );
    await refresh();
    await loadAnalytics();
    return result;
  }

  const logSession = useCallback(async () => {
    if (!courseId) return;
    void recordCourseAccess(courseId);
    try {
      await api("/api/study-sessions", token, {
        method: "POST",
        body: JSON.stringify({ minutes: 25, course_id: courseId }),
      });
      setError("");
      setNotice("25-minute study session logged.");
      setData(await api<Data>("/api/dashboard", token));
      await loadAnalytics();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request could not be completed.",
      );
    }
  }, [courseId, loadAnalytics, recordCourseAccess, token]);

  async function openDocument(doc: Doc, documentCourseId = courseId) {
    if (!documentCourseId || readerLoading) return;
    setCourseId(documentCourseId);
    setReaderLoading(true);
    setError("");
    try {
      const material = await api<ReaderMaterial>(
        `/api/courses/${documentCourseId}/documents/${doc.id}`,
        token,
      );
      void recordCourseAccess(documentCourseId);
      let original: OriginalFile | null = null;
      try {
        original = await apiFile(
          `/api/courses/${documentCourseId}/documents/${doc.id}/file`,
          token,
        );
      } catch {
        setNotice("This older upload has no saved original. Re-upload it to view the original file.");
      }
      setReaderMaterial(material);
      setReaderOriginalUrl(original?.url ?? null);
      setReaderOriginalType(original?.contentType ?? "");
      setReaderElapsedSeconds(0);
      setReaderResizeFrame(null);
      setReaderResizeDrag(null);
      setReaderPptxSlide(0);
      setReaderPptxSlideCount(0);
      setReaderPptxError("");
    } catch (reason) {
      fail(reason);
    } finally {
      setReaderLoading(false);
    }
  }

  async function deleteDocument(doc: Doc) {
    if (!courseId || deletingDocumentId !== null) return;
    if (!window.confirm(`Delete "${doc.fileName}"? This cannot be undone.`)) return;
    setDeletingDocumentId(doc.id);
    setError("");
    try {
      await api(`/api/courses/${courseId}/documents/${doc.id}`, token, {
        method: "DELETE",
      });
      await refresh();
      setNotice(`${doc.fileName} deleted.`);
    } catch (reason) {
      fail(reason);
    } finally {
      setDeletingDocumentId(null);
    }
  }

  async function closeReader() {
    if (!readerMaterial) return;
    const minutes = Math.round(readerElapsedSeconds / 60);
    setReaderMaterial(null);
    setReaderOriginalUrl(null);
    setReaderOriginalType("");
    setReaderElapsedSeconds(0);
    setReaderResizeFrame(null);
    setReaderResizeDrag(null);
    setReaderPptxSlide(0);
    setReaderPptxSlideCount(0);
    setReaderPptxError("");
    if (minutes < 1) {
      setNotice("Reader time under 30 seconds was not added to study time.");
      return;
    }

    try {
      await api("/api/study-sessions", token, {
        method: "POST",
        body: JSON.stringify({ minutes, course_id: courseId }),
      });
      await refresh();
      setNotice(`${minutes} minute${minutes === 1 ? "" : "s"} of study time logged.`);
    } catch (reason) {
      fail(reason);
    }
  }

  async function toggleReaderFullscreen() {
    const modal = readerModalRef.current;
    if (!modal) return;
    try {
      if (document.fullscreenElement === modal) {
        await document.exitFullscreen();
      } else {
        await modal.requestFullscreen();
      }
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? `Could not change fullscreen mode: ${reason.message}`
          : "Could not change fullscreen mode.",
      );
    }
  }

  function calculateReaderResizeFrame(
    direction: ReaderResizeDirection,
    deltaX: number,
    deltaY: number,
    frame: ReaderResizeFrame,
  ): ReaderResizeFrame {
    const margin = 12;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxWidth = Math.max(1, viewportWidth - margin * 2);
    const maxHeight = Math.max(1, viewportHeight - margin * 2);
    const minWidth = Math.min(320, maxWidth);
    const minHeight = Math.min(360, maxHeight);
    const clamp = (value: number, min: number, max: number) =>
      Math.min(max, Math.max(min, value));

    let width = frame.width;
    let left = frame.left;
    if (direction.includes("w")) {
      const fixedRight = frame.left + frame.width;
      const maxWestWidth = Math.max(minWidth, Math.min(maxWidth, fixedRight - margin));
      width = clamp(frame.width - deltaX, minWidth, maxWestWidth);
      left = fixedRight - width;
    } else if (direction.includes("e")) {
      const maxEastWidth = Math.max(
        minWidth,
        Math.min(maxWidth, viewportWidth - margin - frame.left),
      );
      width = clamp(frame.width + deltaX, minWidth, maxEastWidth);
    }

    let height = frame.height;
    let top = frame.top;
    if (direction.includes("n")) {
      const fixedBottom = frame.top + frame.height;
      const maxNorthHeight = Math.max(
        minHeight,
        Math.min(maxHeight, fixedBottom - margin),
      );
      height = clamp(frame.height - deltaY, minHeight, maxNorthHeight);
      top = fixedBottom - height;
    } else if (direction.includes("s")) {
      const maxSouthHeight = Math.max(
        minHeight,
        Math.min(maxHeight, viewportHeight - margin - frame.top),
      );
      height = clamp(frame.height + deltaY, minHeight, maxSouthHeight);
    }

    return {
      left: clamp(left, margin, viewportWidth - margin - width),
      top: clamp(top, margin, viewportHeight - margin - height),
      width,
      height,
    };
  }

  function moveReaderResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = readerResizeDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    setReaderResizeFrame(
      calculateReaderResizeFrame(
        drag.direction,
        event.clientX - drag.startX,
        event.clientY - drag.startY,
        drag.frame,
      ),
    );
  }

  function endReaderResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (readerResizeDrag?.pointerId === event.pointerId) {
      setReaderResizeDrag(null);
    }
  }

  function resizeReaderWithKeyboard(
    event: ReactKeyboardEvent<HTMLDivElement>,
    direction: ReaderResizeDirection,
    modal: HTMLElement | null,
  ) {
    const rect = modal?.getBoundingClientRect();
    if (!rect) return;
    const step = event.shiftKey ? 40 : 16;
    let deltaX = 0;
    let deltaY = 0;
    if (event.key === "ArrowLeft") deltaX = -step;
    else if (event.key === "ArrowRight") deltaX = step;
    else if (event.key === "ArrowUp") deltaY = -step;
    else if (event.key === "ArrowDown") deltaY = step;
    else return;
    event.preventDefault();
    setReaderResizeFrame(
      calculateReaderResizeFrame(direction, deltaX, deltaY, {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }),
    );
  }

  function signOut() {
    setProfileOpen(false);
    resetReminders();
    setClassRoutineManagerOpen(false);
    setClassRoutineEditorOpen(false);
    setClassRoutineEditing(null);
    setClassRoutines([]);
    setClassRoutineLoading(false);
    setClassRoutineError("");
    setClassRoutineSelectedDays([]);
    setClassRoutineDayDetails({});
    localStorage.removeItem("z-top-token");
    sessionStorage.removeItem("z-top-token");
    setToken("");
    setUser(null);
    setData(null);
    setAnalytics(null);
    setStudentProfile(null);
    setProfilePhotoUrl(null);
    setMessages([]);
    setChatSessionId(null);
    setChatSessions([]);
    setChatCourseId("");
    setChatDocumentSelection(null);
    setCourseId("");
    setAsset(null);
    setStudyMaterials([]);
    setStudyMaterialsLoadedToken("");
    setStudyDocumentSelection(null);
    navigateToView("Overview");
  }

  async function openStudentProfile() {
    setProfileOpen(false);
    setProfileBusy(true);
    setError("");
    try {
      const profile = studentProfile ?? await api<StudentProfile>("/api/profile", token);
      setStudentProfile(profile);
      setProfileEditing(false);
      navigateToView("Profile");
      if (!profile.photoAvailable) setProfilePhotoUrl(null);
      else if (!profilePhotoUrl) {
        void apiFile("/api/profile/photo", token)
          .then(({ url }) => setProfilePhotoUrl(url))
          .catch(() => setStudentProfile((current) => current ? { ...current, photoAvailable: false } : current));
      }
    } catch (reason) {
      fail(reason);
    } finally {
      setProfileBusy(false);
    }
  }

  async function changeStudentPhoto(file?: File) {
    if (!file || profilePhotoSaving) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Profile photos must be 5 MB or smaller.");
      return;
    }
    setProfilePhotoSaving(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      await api<{ photoAvailable: boolean }>("/api/profile/photo", token, {
        method: "POST",
        body: form,
      });
      const photo = await apiFile("/api/profile/photo", token);
      setProfilePhotoUrl(photo.url);
      setStudentProfile((current) => current ? { ...current, photoAvailable: true } : current);
      setNotice("Profile photo updated.");
    } catch (reason) {
      fail(reason);
    } finally {
      setProfilePhotoSaving(false);
    }
  }

  async function removeStudentPhoto() {
    if (!studentProfile?.photoAvailable || profilePhotoSaving) return;
    if (!window.confirm("Remove your profile photo?")) return;
    setProfilePhotoSaving(true);
    setError("");
    try {
      await api<{ photoAvailable: boolean }>("/api/profile/photo", token, {
        method: "DELETE",
      });
      setProfilePhotoUrl(null);
      setStudentProfile((current) => current ? { ...current, photoAvailable: false } : current);
      setNotice("Profile photo removed.");
    } catch (reason) {
      fail(reason);
    } finally {
      setProfilePhotoSaving(false);
    }
  }

  async function saveStudentProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studentProfile) return;
    setProfileSaving(true);
    setError("");
    try {
      const updated = await api<StudentProfile>("/api/profile", token, {
        method: "PUT",
        body: JSON.stringify({
          name: studentProfile.name,
          gender: studentProfile.gender,
          father_name: studentProfile.fatherName,
          mother_name: studentProfile.motherName,
          phone: studentProfile.phone,
          location: studentProfile.location,
          education_level: studentProfile.educationLevel,
          school_name: studentProfile.schoolName,
          school_qualification: studentProfile.schoolQualification,
          school_start_year: studentProfile.schoolStartYear,
          school_passout_year: studentProfile.schoolPassoutYear,
          college_name: studentProfile.collegeName,
          college_program: studentProfile.collegeProgram,
          college_start_year: studentProfile.collegeStartYear,
          college_passout_year: studentProfile.collegePassoutYear,
          institution: studentProfile.institution,
          university_department: studentProfile.universityDepartment,
          field_of_study: studentProfile.fieldOfStudy,
          university_start_year: studentProfile.universityStartYear,
          current_year: studentProfile.currentYear,
          expected_graduation_year: studentProfile.expectedGraduationYear,
        }),
      });
      setStudentProfile(updated);
      setUser((current) =>
        current
          ? { ...current, name: updated.name, gender: updated.gender }
          : current,
      );
      setNotice("Student profile saved.");
    } catch (reason) {
      fail(reason);
    } finally {
      setProfileSaving(false);
    }
  }

  if (!ready)
    return (
      <main className={`boot-screen ${darkMode ? "dark-mode" : ""}`}>
        <Image className="brand-logo brand-logo-loading" src={brandLogo} alt="Z-TOP" width={645} height={575} priority unoptimized />
        <LoaderCircle className="spin" size={18} />
      </main>
    );

  if (!user)
    return (
      <main
        className={`auth-page ${darkMode ? "dark-mode" : ""}`}
        data-gender={authMode === "register" ? gender || undefined : undefined}
      >
        <header className="auth-nav">
          <a className="auth-logo" href="#home" aria-label="Z-Top home">
            <Image className="brand-logo brand-logo-auth" src={brandLogo} alt="Z-TOP" width={645} height={575} priority unoptimized />
          </a>
          <div className="auth-nav-actions">
            <button
              className="theme-toggle"
              type="button"
              onClick={() => setDarkMode((enabled) => !enabled)}
              aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button className="auth-help" onClick={() => setHelpOpen(true)}>Help</button>
            <button className="auth-signup" onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setError(""); }}>
              {authMode === "register" ? "Sign In" : "Sign Up"}
            </button>
          </div>
        </header>
        <div className="auth-layout">
          <section className="auth-panel">
            <div className="auth-form-wrap">
              <h1>{authMode === "register" ? "Create your account" : "Welcome back"}</h1>
              <p className="auth-intro">{authMode === "register" ? "Start building a calmer, more connected study routine." : "Log in to your Z-TOP academic co-pilot"}</p>
              <form onSubmit={signIn} className="auth-form">
                {authMode === "register" && (
                  <>
                    <div className="auth-field-row">
                      <label className="auth-field">
                        <span>First name</span>
                        <input required maxLength={60} autoComplete="given-name" value={signupFirstName} onChange={(event) => setSignupFirstName(event.target.value)} placeholder="Alex" />
                      </label>
                      <label className="auth-field">
                        <span>Last name</span>
                        <input required maxLength={60} autoComplete="family-name" value={signupLastName} onChange={(event) => setSignupLastName(event.target.value)} placeholder="Morgan" />
                      </label>
                    </div>
                    <div className="auth-field-row">
                      <label className="auth-field">
                        <span>Date of birth</span>
                        <input required type="date" autoComplete="bday" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} />
                      </label>
                      <label className="auth-field">
                        <span>Gender</span>
                        <select
                          required
                          value={gender}
                          onChange={(event) => {
                            const value = event.target.value;
                            setGender(value === "male" || value === "female" ? value : "");
                          }}
                        >
                          <option value="" disabled>Select gender</option>
                          <option value="female">Female</option>
                          <option value="male">Male</option>
                        </select>
                      </label>
                    </div>
                  </>
                )}
                <label className="auth-field">
                  <span>Email address</span>
                  <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@gmail.com" />
                </label>
                <label className="auth-field">
                  <span>Password</span>
                  <span className="auth-password-wrap">
                    <input required type={showPassword ? "text" : "password"} minLength={authMode === "register" ? 8 : undefined} autoComplete={authMode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={authMode === "register" ? "At least 8 characters" : "Enter your password"} />
                    <button type="button" className="password-visibility" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"}>
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                </label>
                {authMode === "login" && (
                  <label className="remember-option">
                    <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />
                    <span>Remember me</span>
                  </label>
                )}
                {error && <p className="form-error">{error}</p>}
                <button className="button auth-submit" disabled={busy}>
                  {busy && <LoaderCircle className="spin" size={17} />}
                  {authMode === "register" ? "Create account" : "Log In"}
                  {!busy && <ArrowUpRight size={16} />}
                </button>
              </form>
              <p className="auth-foot">
                {authMode === "register" ? (
                  <>Already have an account? <button onClick={() => { setAuthMode("login"); setError(""); }}>Sign in</button></>
                ) : (
                  <>Don&apos;t have an account? <button onClick={() => { setAuthMode("register"); setError(""); }}>Sign up free</button></>
                )}
              </p>
            </div>
          </section>
          <aside className="auth-visual" aria-label="Study workspace">
            <div className="auth-visual-note">
              <span className="note-stars"><Sparkles size={17} /> A NOTE FOR TODAY</span>
              <p>Small, focused sessions make difficult ideas easier to return to.</p>
              <span className="note-caption">YOUR STUDY SPACE, IN ONE PLACE</span>
            </div>
          </aside>
        </div>
        {helpOpen && (
          <Modal title="Sign-in help" close={() => setHelpOpen(false)}>
            <div className="auth-help-copy">
              <p>Use the email address and password you registered with.</p>
              <p>New to Z-TOP? Choose <strong>Sign Up</strong> to create an account. Passwords must contain at least 8 characters.</p>
              <p>For this local version, account data is saved in the app&apos;s local database.</p>
            </div>
          </Modal>
        )}
      </main>
    );

  const courses = data?.courses ?? [];
  const coursesWithNotes = courses.filter((item) => item.documents.length > 0);
  const normalizedNotesSearch = courseNotesSearch.trim().toLowerCase();
  const filteredCoursesWithNotes = coursesWithNotes
    .map((item) => ({
      ...item,
      documents: item.documents.filter((doc) =>
        `${item.code} ${item.title} ${doc.fileName}`
          .toLowerCase()
          .includes(normalizedNotesSearch),
      ),
    }))
    .filter((item) => item.documents.length > 0);
  const recentlyAccessedCourses = courses
    .filter((item) => item.lastAccessedAt)
    .sort(
      (left, right) =>
        Date.parse(right.lastAccessedAt ?? "") -
        Date.parse(left.lastAccessedAt ?? ""),
    )
    .slice(0, 3);
  const tasks = data?.tasks ?? [];
  const plannerSearchTerm = plannerSearch.trim().toLowerCase();
  const filteredPlannerTasks = tasks.filter((task) => {
    if (plannerCourseFilter !== "all" && task.courseId !== plannerCourseFilter) return false;
    if (!plannerSearchTerm) return true;
    const taskCourse = courses.find((item) => item.id === task.courseId);
    const searchableText = [
      task.title,
      taskCourse?.code,
      taskCourse?.title,
      task.courseId === null ? "personal" : "",
      task.dueDate,
      dateLabel(task.dueDate),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return searchableText.includes(plannerSearchTerm);
  });
  const generatedPlanCourses = courses.filter((item) =>
    tasks.some(
      (task) => task.courseId === item.id && task.title.startsWith("[Plan]"),
    ),
  );
  const selectedPlanCourseId = generatedPlanCourses.some(
    (item) => item.id === planCourseToRemove,
  )
    ? planCourseToRemove
    : (generatedPlanCourses[0]?.id ?? "");
  const course = courses.find((item) => item.id === courseId);
  const courseQuizAverage = course
    ? analytics?.courses.find((item) => item.id === course.id)?.averageScore ?? null
    : null;
  const courseQuizPercent = courseQuizAverage === null
    ? 0
    : Math.max(0, Math.min(100, Math.round(courseQuizAverage)));
  const courseDetail = courses.find((item) => item.id === courseDetailId);
  const chatCourse = courses.find((item) => item.id === chatCourseId);
  const selectedChatDocumentIds = chatCourse
    ? chatDocumentSelection?.courseId === chatCourse.id
      ? chatDocumentSelection.documentIds.filter((id) => chatCourse.documents.some((doc) => doc.id === id))
      : chatCourse.documents.map((doc) => doc.id)
    : [];
  const effectiveChatDocumentIds = selectedChatDocumentIds.length
    ? selectedChatDocumentIds
    : chatCourse?.documents.map((doc) => doc.id) ?? [];
  const selectedStudyDocumentIds = course
    ? studyDocumentSelection && studyDocumentSelection.courseId === course.id
      ? studyDocumentSelection.documentIds.filter((id) => course.documents.some((doc) => doc.id === id))
      : course.documents.map((doc) => doc.id)
    : [];
  const readerIsPptx = Boolean(
    readerOriginalUrl &&
      (readerOriginalType.includes("presentationml.presentation") ||
        readerMaterial?.fileName.toLowerCase().endsWith(".pptx")),
  );
  const educationHistory = studentProfile
    ? [
        {
          level: "University",
          institution: studentProfile.institution ?? "",
          primary: studentProfile.universityDepartment ?? "",
          secondary: studentProfile.fieldOfStudy ?? "",
          startYear: studentProfile.universityStartYear ?? null,
          passoutYear: studentProfile.expectedGraduationYear ?? null,
          yearLabel: "Expected pass-out",
        },
        {
          level: "College",
          institution: studentProfile.collegeName ?? "",
          primary: studentProfile.collegeProgram ?? "",
          secondary: "",
          startYear: studentProfile.collegeStartYear ?? null,
          passoutYear: studentProfile.collegePassoutYear ?? null,
          yearLabel: "Pass-out",
        },
        {
          level: "School",
          institution: studentProfile.schoolName ?? "",
          primary: studentProfile.schoolQualification ?? "",
          secondary: "",
          startYear: studentProfile.schoolStartYear ?? null,
          passoutYear: studentProfile.schoolPassoutYear ?? null,
          yearLabel: "Pass-out",
        },
      ].filter((entry) => entry.institution.trim())
    : [];
  const exportStudentDossier = () => {
    if (!studentProfile) return;
    const lines = [
      "STUDENT DOSSIER",
      "",
      `Name: ${studentProfile.name}`,
      `Email: ${studentProfile.email}`,
      `Phone: ${studentProfile.phone || "Not provided"}`,
      `Location: ${studentProfile.location || "Not provided"}`,
      "",
      "ACADEMIC HISTORY",
      ...[...educationHistory].reverse().map((entry) => {
        const details = [entry.primary, entry.secondary].filter(Boolean).join(" • ");
        const years = entry.startYear && entry.passoutYear
          ? `${entry.startYear}–${entry.level === "University" ? "Expected " : ""}${entry.passoutYear}`
          : entry.passoutYear
            ? `${entry.yearLabel} ${entry.passoutYear}`
            : entry.startYear
              ? `Started ${entry.startYear}`
              : "";
        return `- ${entry.level}: ${entry.institution}${details ? ` — ${details}` : ""}${years ? ` (${years})` : ""}`;
      }),
      "",
      "GUARDIANS",
      `Father: ${studentProfile.fatherName || "Not provided"}`,
      `Mother: ${studentProfile.motherName || "Not provided"}`,
    ];
    const url = URL.createObjectURL(
      new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    const safeName = studentProfile.name.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
    link.href = url;
    link.download = `${safeName || "student"}_dossier.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Student dossier exported.");
  };
  const pending = tasks.filter((task) => task.status !== "COMPLETED");
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const firstName = user.name.trim().split(/\s+/)[0];
  const scoredCourses = analytics?.courses.filter((item) => item.averageScore !== null) ?? [];
  const averageScore = scoredCourses.length
    ? Math.round(scoredCourses.reduce((sum, item) => sum + (item.averageScore ?? 0), 0) / scoredCourses.length)
    : null;
  const totalQuizAttempts = analytics?.courses.reduce(
    (sum, item) => sum + item.quizAttempts,
    0,
  ) ?? 0;
  const reminderCount =
    (reminders?.deadlines.length ?? 0) +
    (reminders?.studyReminder ? 1 : 0);
  const progressStudyMinutes = analytics?.studyMinutesWeek ?? 0;
  const progressChartMax = Math.max(
    60,
    ...(analytics?.dailyStudy.map((day) => day.minutes) ?? [0]),
  );

  return (
    <div
      className={`app-shell ${view !== "Overview" ? "feature-mode" : ""} ${darkMode ? "dark-mode" : ""} ${sidebarIsOpen ? "sidebar-open" : "sidebar-closed"}`}
      data-gender={user.gender ?? undefined}
    >
      <aside className="sidebar" id="workspace-sidebar" aria-label="Workspace navigation">
        <a className="wordmark" href="#home">
          <Image className="brand-logo brand-logo-sidebar" src={brandLogo} alt="Z-TOP" width={645} height={575} priority unoptimized />
        </a>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {nav.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${view === label ? "active" : ""}`}
              onClick={() => openView(label)}
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
              {label === "Planner" && pending.length > 0 && (
                <span className="nav-count">{pending.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="side-tip">
            <Clock3 size={17} />
            <span>
              Need a reset?
              <br />
              <strong>Log a 25-minute session.</strong>
            </span>
            <button
              onClick={logSession}
              title="Log a study session"
              aria-label="Log study session"
            >
              <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="profile-row">
            <span className="avatar">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="profile-name">
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </span>
            <button onClick={signOut} title="Sign out" aria-label="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
        <button
          className="sidebar-collapse-button"
          type="button"
          aria-label="Collapse sidebar"
          aria-controls="workspace-sidebar"
          aria-expanded={sidebarIsOpen}
          title="Collapse sidebar"
          onClick={() => setSidebarOpen(false)}
        >
          <ChevronLeft size={18} />
        </button>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-leading">
            {!sidebarIsOpen && (
              <button
                className="sidebar-menu-toggle"
                type="button"
                aria-label="Open navigation menu"
                aria-controls="workspace-sidebar"
                aria-expanded={sidebarIsOpen}
                title="Open navigation menu"
                onClick={() => setSidebarOpen(true)}
              >
                <Menu size={19} />
              </button>
            )}
            <div className="breadcrumb">
              {view !== "Overview" && (
                <button
                  className="back-to-overview"
                  type="button"
                  onClick={() => openView("Overview")}
                >
                  <ArrowLeft size={14} />
                  Back
                </button>
              )}
              Workspace <span>/</span> <strong>{view}</strong>
            </div>
          </div>
          <div className="topbar-right">
            <button
              className="theme-toggle"
              type="button"
              onClick={() => setDarkMode((enabled) => !enabled)}
              aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
              title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <div className="notification-anchor" ref={notificationPanelRef}>
              <button
                className="notification-button"
                type="button"
                aria-label={`Reminders${reminderCount ? `, ${reminderCount} pending` : ""}`}
                title="Reminders"
                aria-haspopup="dialog"
                aria-expanded={notificationsOpen}
                aria-controls="notification-panel"
                onClick={() => {
                  const nextOpen = !notificationsOpen;
                  setNotificationsOpen(nextOpen);
                  if (
                    nextOpen &&
                    Date.now() - remindersFetchedAt > 5 * 60 * 1000
                  ) {
                    void loadReminders();
                  }
                }}
              >
                <Bell size={18} />
                {reminderCount > 0 && (
                  <span className="notification-badge" aria-hidden="true">
                    {reminderCount > 9 ? "9+" : reminderCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <section
                  className="notification-panel"
                  id="notification-panel"
                  role="dialog"
                  aria-label="Reminders"
                >
                  <div className="notification-panel-heading">
                    <div>
                      <p className="eyebrow">YOUR REMINDERS</p>
                      <h2>Notifications</h2>
                    </div>
                    <button
                      type="button"
                      className="notification-close"
                      aria-label="Close reminders"
                      onClick={() => setNotificationsOpen(false)}
                    >
                      <X size={17} />
                    </button>
                  </div>
                  {reminderLoading ? (
                    <p className="notification-state">Checking your deadlines and study activity…</p>
                  ) : reminderError ? (
                    <div className="notification-state notification-error" role="alert">
                      <p>{reminderError}</p>
                      <button type="button" onClick={() => void loadReminders()}>
                        Try again
                      </button>
                    </div>
                  ) : reminders ? (
                    <>
                      <section className="notification-section">
                        <p className="notification-section-title">
                          <CalendarDays size={14} /> Upcoming deadlines
                        </p>
                        {reminders.deadlines.length ? (
                          reminders.deadlines.map((deadline) => {
                            const dueLabel =
                              deadline.daysUntil < 0
                                ? `${Math.abs(deadline.daysUntil)} ${Math.abs(deadline.daysUntil) === 1 ? "day" : "days"} overdue`
                                : deadline.daysUntil === 0
                                  ? "Due today"
                                  : deadline.daysUntil === 1
                                    ? "Due tomorrow"
                                    : `Due in ${deadline.daysUntil} days`;
                            return (
                              <button
                                className="notification-deadline"
                                type="button"
                                key={deadline.id}
                                onClick={() => {
                                  setNotificationsOpen(false);
                                  openView("Planner");
                                }}
                              >
                                <span className="notification-deadline-copy">
                                  <strong>{deadline.title}</strong>
                                  <small>{dueLabel} · {deadline.priority.toLowerCase()} priority</small>
                                </span>
                                <ChevronRight size={15} />
                              </button>
                            );
                          })
                        ) : (
                          <p className="notification-muted">No deadlines due in the next 7 days.</p>
                        )}
                      </section>
                      {reminders.studyReminder && (
                        <section className="notification-study">
                          <p className="notification-section-title">
                            <Sparkles size={14} />
                            {reminders.studyReminder.aiGenerated ? "AI study nudge" : "Study nudge"}
                          </p>
                          <p>{reminders.studyReminder.message}</p>
                          <small>
                            {reminders.studyReminder.minutesToday} / {reminders.studyReminder.dailyGoalMinutes} min today
                            {" · "}
                            {reminders.studyReminder.minutesThisWeek} min this week
                          </small>
                          <button
                            type="button"
                            className="notification-action"
                            onClick={() => {
                              setNotificationsOpen(false);
                              openView("Progress");
                            }}
                          >
                            View study progress <ArrowUpRight size={14} />
                          </button>
                        </section>
                      )}
                      {!reminders.deadlines.length && !reminders.studyReminder && (
                        <p className="notification-state">You’re all caught up. Keep up the good work!</p>
                      )}
                    </>
                  ) : (
                    <p className="notification-state">Reminders are not available yet.</p>
                  )}
                </section>
              )}
            </div>
            <div className="today-label">
              <Clock3 size={15} />
              <span className="today-date-time">
                <span>{today}</span>
                {liveTime && <time className="today-live-time">{liveTime}</time>}
              </span>
            </div>
            <div className="profile-menu-anchor" ref={profilePanelRef}>
              <button
                className="profile-trigger"
                type="button"
                aria-label="Open student profile"
                aria-expanded={profileOpen}
                aria-controls="student-profile-menu"
                onClick={() => setProfileOpen((open) => !open)}
              >
                <span
                  className="avatar top-avatar"
                  style={profilePhotoUrl ? { backgroundImage: `url("${profilePhotoUrl}")` } : undefined}
                >
                  {!profilePhotoUrl && user.name.slice(0, 1).toUpperCase()}
                </span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {profileOpen && (
                <section
                  className="profile-menu"
                  id="student-profile-menu"
                  aria-label="Student profile"
                >
                  <div className="profile-menu-heading">
                    <span
                      className="avatar profile-menu-avatar"
                      style={profilePhotoUrl ? { backgroundImage: `url("${profilePhotoUrl}")` } : undefined}
                    >
                      {!profilePhotoUrl && user.name.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="profile-identity">
                      <p className="eyebrow">STUDENT PROFILE</p>
                      <strong>{user.name}</strong>
                      <span>{user.email}</span>
                    </div>
                  </div>
                  <dl className="profile-overview">
                    <div>
                      <dt>Courses</dt>
                      <dd>{data?.stats.courseCount ?? courses.length}</dd>
                    </div>
                    <div>
                      <dt>Study notes</dt>
                      <dd>{data?.stats.documents ?? 0}</dd>
                    </div>
                    <div>
                      <dt>Open tasks</dt>
                      <dd>{data?.stats.openTasks ?? pending.length}</dd>
                    </div>
                    <div>
                      <dt>Study this week</dt>
                      <dd>{Math.floor((data?.stats.studyMinutes ?? 0) / 60)}h {(data?.stats.studyMinutes ?? 0) % 60}m</dd>
                    </div>
                  </dl>
                  <button
                    className="profile-menu-manage"
                    type="button"
                    onClick={() => void openStudentProfile()}
                    disabled={profileBusy}
                  >
                    {profileBusy ? <LoaderCircle className="spin" size={15} /> : <UserRound size={15} />}
                    Open full profile
                    <ArrowUpRight size={14} />
                  </button>
                  <button
                    className="profile-menu-signout"
                    type="button"
                    onClick={signOut}
                  >
                    <LogOut size={15} />
                    Sign out
                  </button>
                </section>
              )}
            </div>
          </div>
        </header>
        <div className="content-wrap">
          {(error || notice) && (
            <div
              className={`toast ${error ? "toast-error" : "toast-success"}`}
              role="status"
            >
              <span>{error || notice}</span>
              <button
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
                aria-label="Dismiss"
              >
                <X size={15} />
              </button>
            </div>
          )}
          {view === "Profile" && (
            <section className="page-section student-profile-page">
              {studentProfile && !profileEditing && (
                <div className="profile-dossier">
                  <div className="dossier-breadcrumb">
                    <span>Workspace</span>
                    <span aria-hidden="true">/</span>
                    <span>Student profile</span>
                    <strong>Personal dossier</strong>
                  </div>
                  <section className="dossier-profile-card" aria-label="Student dossier">
                    <div className="dossier-cover">
                      <span className="dossier-cover-badge">
                        <GraduationCap size={14} />
                        Personal academic profile
                      </span>
                    </div>
                    <div className="dossier-profile-content">
                      <header className="dossier-identity-row">
                        <div className="dossier-identity">
                          <div className="dossier-photo-wrap">
                            <div
                              className={`dossier-photo ${profilePhotoUrl ? "dossier-photo-image" : ""}`}
                              role={profilePhotoUrl ? "img" : undefined}
                              aria-label={profilePhotoUrl ? `${studentProfile.name} profile photo` : undefined}
                              style={profilePhotoUrl ? { backgroundImage: `url("${profilePhotoUrl}")` } : undefined}
                            >
                              {!profilePhotoUrl && studentProfile.name.slice(0, 1).toUpperCase()}
                            </div>
                            <button
                              className="dossier-photo-edit"
                              type="button"
                              onClick={() => setProfileEditing(true)}
                              aria-label="Edit profile photo"
                            >
                              <Camera size={13} />
                              Photo
                            </button>
                          </div>
                          <div className="dossier-title-block">
                            <p className="eyebrow">STUDENT DOSSIER</p>
                            <h1>{studentProfile.name}</h1>
                            <p className="dossier-subtitle">
                              {[studentProfile.fieldOfStudy, studentProfile.institution].filter(Boolean).join(" • ") || "Student profile"}
                            </p>
                            {(studentProfile.educationLevel || studentProfile.currentYear || studentProfile.expectedGraduationYear) && (
                              <div className="dossier-meta">
                                {studentProfile.educationLevel && <span>{studentProfile.educationLevel}</span>}
                                {studentProfile.currentYear && <span>{studentProfile.currentYear}</span>}
                                {studentProfile.expectedGraduationYear && <span>Expected graduation {studentProfile.expectedGraduationYear}</span>}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="dossier-actions">
                          <button
                            className="button button-outline"
                            type="button"
                            onClick={exportStudentDossier}
                          >
                            <Download size={15} />
                            Export dossier
                          </button>
                          <button
                            className="button button-dark dossier-edit-button"
                            type="button"
                            onClick={() => setProfileEditing(true)}
                          >
                            <Pencil size={15} />
                            Edit profile
                          </button>
                        </div>
                      </header>
                    </div>
                  </section>
                  <div className="dossier-grid">
                    <section className="dossier-academics">
                      <div className="dossier-section-heading">
                        <div className="dossier-section-icon">
                          <GraduationCap size={17} />
                        </div>
                        <h2>Academic history</h2>
                        <button
                          className="dossier-section-action"
                          type="button"
                          onClick={() => setProfileEditing(true)}
                        >
                          <Pencil size={13} />
                          Edit history
                        </button>
                      </div>
                      {educationHistory.length ? (
                        <div className="dossier-history-list">
                          {[...educationHistory].reverse().map((entry) => (
                            <article className="dossier-academic-entry" key={`${entry.level}-${entry.institution}`}>
                              <span
                                className={`dossier-timeline-node${entry.level === "University" ? " active" : ""}`}
                                aria-hidden="true"
                              />
                              <div className="dossier-entry-title">
                                <div>
                                  <h3>{entry.institution}</h3>
                                  <p>{[entry.level, entry.primary, entry.secondary].filter(Boolean).join(" • ")}</p>
                                </div>
                                <span>
                                  {entry.startYear && entry.passoutYear
                                    ? `${entry.startYear}â€“${entry.level === "University" ? "Expected " : ""}${entry.passoutYear}`
                                    : entry.passoutYear
                                      ? `${entry.yearLabel} ${entry.passoutYear}`
                                      : entry.startYear
                                        ? `Started ${entry.startYear}`
                                        : entry.level}
                                </span>
                              </div>
                              {(entry.primary || entry.secondary || (entry.level === "University" && studentProfile.currentYear)) && (
                                <div className="dossier-academic-facts">
                                  {entry.primary && (
                                    <span>
                                      <small>{entry.level === "University" ? "Department" : entry.level === "College" ? "Program" : "Qualification"}</small>
                                      <strong>{entry.primary}</strong>
                                    </span>
                                  )}
                                  {entry.secondary && (
                                    <span><small>Major / focus</small><strong>{entry.secondary}</strong></span>
                                  )}
                                  {entry.level === "University" && studentProfile.currentYear && (
                                    <span><small>Current year</small><strong>{studentProfile.currentYear}</strong></span>
                                  )}
                                </div>
                              )}
                            </article>
                          ))}
                        </div>
                      ) : (
                        <div className="dossier-empty">
                          <p>Add your school, college, or university to complete your academic profile.</p>
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => setProfileEditing(true)}
                          >
                            Add education details <ArrowUpRight size={14} />
                          </button>
                        </div>
                      )}
                    </section>
                    <aside className="dossier-side">
                      <section className="dossier-side-section">
                        <div className="dossier-section-heading">
                          <div className="dossier-section-icon">
                            <UserRound size={16} />
                          </div>
                          <h2>Personal &amp; contact</h2>
                        </div>
                        <dl className="dossier-details">
                          <div><dt>Name</dt><dd>{studentProfile.name}</dd></div>
                          <div><dt>Email</dt><dd>{studentProfile.email}</dd></div>
                          {studentProfile.phone && <div><dt>Phone</dt><dd>{studentProfile.phone}</dd></div>}
                          {studentProfile.location && <div><dt>Location</dt><dd>{studentProfile.location}</dd></div>}
                        </dl>
                      </section>
                      <section className="dossier-side-section">
                        <div className="dossier-section-heading">
                          <div className="dossier-section-icon dossier-guardians-icon">
                            <UsersRound size={16} />
                          </div>
                          <h2>Guardians</h2>
                        </div>
                        {studentProfile.fatherName || studentProfile.motherName ? (
                          <div className="dossier-guardians">
                            {studentProfile.fatherName && (
                              <div><strong>{studentProfile.fatherName}</strong><span>Father</span></div>
                            )}
                            {studentProfile.motherName && (
                              <div><strong>{studentProfile.motherName}</strong><span>Mother</span></div>
                            )}
                          </div>
                        ) : (
                          <div className="dossier-empty">
                            <p>Guardian names haven&apos;t been added yet.</p>
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => setProfileEditing(true)}
                            >
                              Add guardian names <ArrowUpRight size={14} />
                            </button>
                          </div>
                        )}
                      </section>
                      <section className="dossier-snapshot-card" aria-label="Workspace snapshot">
                        <div className="dossier-snapshot-heading">
                          <div>
                            <p className="eyebrow">YOUR WORKSPACE</p>
                            <h3>Learning snapshot</h3>
                          </div>
                          <span className="dossier-streak">
                            <Sparkles size={13} />
                            {analytics ? `${analytics.streakDays}d streak` : "Activity pending"}
                          </span>
                        </div>
                        <div className="dossier-course-pills">
                          {courses.length ? courses.slice(0, 4).map((courseItem) => (
                            <span key={courseItem.id}>{courseItem.code}</span>
                          )) : <span className="dossier-no-courses">No courses yet</span>}
                          {courses.length > 4 && <span>+{courses.length - 4} more</span>}
                        </div>
                        <div className="dossier-snapshot-stats">
                          <div>
                            <span>Open tasks</span>
                            <strong>{pending.length}</strong>
                          </div>
                          <div>
                            <span>Study this week</span>
                            <strong>
                              {analytics
                                ? `${Math.floor(progressStudyMinutes / 60)}h ${progressStudyMinutes % 60}m`
                                : "—"}
                            </strong>
                          </div>
                        </div>
                        <div className="dossier-quick-links">
                          <button type="button" onClick={() => openView("Planner")}>
                            Planner <ArrowUpRight size={12} />
                          </button>
                          <button type="button" onClick={() => openView("Z-Study")}>
                            Z-Study <ArrowUpRight size={12} />
                          </button>
                          <button type="button" onClick={() => openView("Progress")}>
                            Progress <ArrowUpRight size={12} />
                          </button>
                        </div>
                      </section>
                    </aside>
                  </div>
                </div>
              )}
              {studentProfile && profileEditing && (
                <>
              <PageTitle
                eyebrow="YOUR STUDENT DETAILS"
                title="Edit student profile"
                body="Keep your personal and educational information up to date."
              >
                <button className="button button-outline" onClick={() => setProfileEditing(false)}>
                  View dossier
                </button>
              </PageTitle>
                <div className="profile-editor profile-editor-unified">
                  <div className="profile-editor-heading">
                    <p className="eyebrow">PROFILE DETAILS</p>
                    <h2>Student information</h2>
                    <p className="muted">Update personal details and your complete academic history here.</p>
                  </div>
                  <div className="profile-photo-editor">
                    <div
                      className={`profile-photo-preview ${profilePhotoUrl ? "profile-photo-has-image" : ""}`}
                      role={profilePhotoUrl ? "img" : undefined}
                      aria-label={profilePhotoUrl ? `${studentProfile.name} profile photo` : undefined}
                      style={profilePhotoUrl ? { backgroundImage: `url("${profilePhotoUrl}")` } : undefined}
                    >
                      {!profilePhotoUrl && studentProfile.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="profile-photo-details">
                      <strong>Profile photo</strong>
                      <p>JPG, PNG, GIF, WebP, or BMP. Maximum 5 MB.</p>
                      <div className="profile-photo-actions">
                        <label className="button button-outline profile-photo-picker">
                          {profilePhotoSaving ? <LoaderCircle className="spin" size={15} /> : <Camera size={15} />}
                          {profilePhotoUrl ? "Change photo" : "Add photo"}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"
                            disabled={profilePhotoSaving}
                            onChange={(event) => {
                              void changeStudentPhoto(event.currentTarget.files?.[0]);
                              event.currentTarget.value = "";
                            }}
                          />
                        </label>
                        {studentProfile.photoAvailable && (
                          <button
                            className="text-button profile-photo-remove"
                            type="button"
                            onClick={() => void removeStudentPhoto()}
                            disabled={profilePhotoSaving}
                          >
                            <Trash2 size={14} />
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <form className="profile-edit-form" onSubmit={saveStudentProfile}>
                    <section className="profile-form-section">
                      <div className="profile-form-section-heading">
                        <UserRound size={17} />
                        <div><h3>Personal &amp; contact</h3><p>Basic information and family contacts.</p></div>
                      </div>
                      <div className="profile-fields">
                        <label className="profile-field">
                          <span>Full name</span>
                          <input required maxLength={120} autoComplete="name" value={studentProfile.name} onChange={(event) => setStudentProfile({ ...studentProfile, name: event.target.value })} />
                        </label>
                        <label className="profile-field">
                          <span>Gender for study-space photo</span>
                          <select
                            required
                            value={studentProfile.gender ?? ""}
                            onChange={(event) => {
                              const selectedGender = event.target.value;
                              if (
                                selectedGender === "male" ||
                                selectedGender === "female"
                              ) {
                                setStudentProfile({
                                  ...studentProfile,
                                  gender: selectedGender,
                                });
                              }
                            }}
                          >
                            <option value="" disabled>
                              Select gender
                            </option>
                            <option value="female">Female</option>
                            <option value="male">Male</option>
                          </select>
                        </label>
                        <label className="profile-field">
                          <span>Account email</span>
                          <input type="email" value={studentProfile.email} readOnly />
                          <small>Your sign-in email can&apos;t be changed here.</small>
                        </label>
                        <label className="profile-field">
                          <span>Father&apos;s name <small>Optional</small></span>
                          <input maxLength={120} autoComplete="off" value={studentProfile.fatherName} onChange={(event) => setStudentProfile({ ...studentProfile, fatherName: event.target.value })} placeholder="Add father's name" />
                        </label>
                        <label className="profile-field">
                          <span>Mother&apos;s name <small>Optional</small></span>
                          <input maxLength={120} autoComplete="off" value={studentProfile.motherName} onChange={(event) => setStudentProfile({ ...studentProfile, motherName: event.target.value })} placeholder="Add mother's name" />
                        </label>
                        <label className="profile-field">
                          <span>Phone number <small>Optional</small></span>
                          <input type="tel" maxLength={40} autoComplete="tel" value={studentProfile.phone} onChange={(event) => setStudentProfile({ ...studentProfile, phone: event.target.value })} placeholder="Add a phone number" />
                        </label>
                        <label className="profile-field">
                          <span>Location <small>Optional</small></span>
                          <input maxLength={160} autoComplete="address-level2" value={studentProfile.location} onChange={(event) => setStudentProfile({ ...studentProfile, location: event.target.value })} placeholder="City or campus area" />
                        </label>
                      </div>
                    </section>
                    <section className="profile-form-section profile-education-section">
                      <div className="profile-form-section-heading">
                        <GraduationCap size={18} />
                        <div><h3>Academic history</h3><p>Add your school, college, and university details with study dates.</p></div>
                      </div>
                      <div className="education-stage-list">
                        <section className="education-stage">
                          <div className="education-stage-heading"><h4>School</h4><span>Secondary education</span></div>
                          <div className="profile-fields">
                            <label className="profile-field">
                              <span>School name</span>
                              <input maxLength={160} value={studentProfile.schoolName} onChange={(event) => setStudentProfile({ ...studentProfile, schoolName: event.target.value })} placeholder="School name" />
                            </label>
                            <label className="profile-field">
                              <span>Qualification</span>
                              <input maxLength={120} value={studentProfile.schoolQualification} onChange={(event) => setStudentProfile({ ...studentProfile, schoolQualification: event.target.value })} placeholder="Diploma or certificate" />
                            </label>
                            <label className="profile-field">
                              <span>Study start year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.schoolStartYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, schoolStartYear: event.target.value ? Number(event.target.value) : null })} placeholder="Start year" />
                            </label>
                            <label className="profile-field">
                              <span>Pass-out year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.schoolPassoutYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, schoolPassoutYear: event.target.value ? Number(event.target.value) : null })} placeholder="Graduation year" />
                            </label>
                          </div>
                        </section>
                        <section className="education-stage">
                          <div className="education-stage-heading"><h4>College</h4><span>College or preparatory studies</span></div>
                          <div className="profile-fields">
                            <label className="profile-field">
                              <span>College name</span>
                              <input maxLength={160} value={studentProfile.collegeName} onChange={(event) => setStudentProfile({ ...studentProfile, collegeName: event.target.value })} placeholder="College name" />
                            </label>
                            <label className="profile-field">
                              <span>Program or department</span>
                              <input maxLength={120} value={studentProfile.collegeProgram} onChange={(event) => setStudentProfile({ ...studentProfile, collegeProgram: event.target.value })} placeholder="Program or department" />
                            </label>
                            <label className="profile-field">
                              <span>Study start year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.collegeStartYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, collegeStartYear: event.target.value ? Number(event.target.value) : null })} placeholder="Start year" />
                            </label>
                            <label className="profile-field">
                              <span>Pass-out year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.collegePassoutYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, collegePassoutYear: event.target.value ? Number(event.target.value) : null })} placeholder="Graduation year" />
                            </label>
                          </div>
                        </section>
                        <section className="education-stage">
                          <div className="education-stage-heading"><h4>University</h4><span>Current or most recent university</span></div>
                          <div className="profile-fields">
                            <label className="profile-field">
                              <span>University name</span>
                              <input maxLength={160} autoComplete="organization" value={studentProfile.institution} onChange={(event) => setStudentProfile({ ...studentProfile, institution: event.target.value })} placeholder="University name" />
                            </label>
                            <label className="profile-field">
                              <span>Education level</span>
                              <select value={studentProfile.educationLevel} onChange={(event) => setStudentProfile({ ...studentProfile, educationLevel: event.target.value })}>
                                <option value="">Choose a level</option>
                                <option value="College">College</option>
                                <option value="University">University</option>
                                <option value="Other">Other</option>
                              </select>
                            </label>
                            <label className="profile-field">
                              <span>Department</span>
                              <input maxLength={160} value={studentProfile.universityDepartment} onChange={(event) => setStudentProfile({ ...studentProfile, universityDepartment: event.target.value })} placeholder="Department" />
                            </label>
                            <label className="profile-field">
                              <span>Major / field of study</span>
                              <input maxLength={120} value={studentProfile.fieldOfStudy} onChange={(event) => setStudentProfile({ ...studentProfile, fieldOfStudy: event.target.value })} placeholder="Major or subject" />
                            </label>
                            <label className="profile-field">
                              <span>Study start year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.universityStartYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, universityStartYear: event.target.value ? Number(event.target.value) : null })} placeholder="Start year" />
                            </label>
                            <label className="profile-field">
                              <span>Current year or grade</span>
                              <input maxLength={80} value={studentProfile.currentYear} onChange={(event) => setStudentProfile({ ...studentProfile, currentYear: event.target.value })} placeholder="e.g. Year 2" />
                            </label>
                            <label className="profile-field">
                              <span>Pass-out / expected graduation year</span>
                              <input type="number" min={1900} max={2200} value={studentProfile.expectedGraduationYear ?? ""} onChange={(event) => setStudentProfile({ ...studentProfile, expectedGraduationYear: event.target.value ? Number(event.target.value) : null })} placeholder="Graduation year" />
                            </label>
                          </div>
                        </section>
                      </div>
                    </section>
                    <div className="profile-form-actions">
                      <span>Only you can see this information.</span>
                      <button className="button button-dark" type="submit" disabled={profileSaving}>
                        {profileSaving && <LoaderCircle className="spin" size={16} />}
                        Save changes
                      </button>
                    </div>
                  </form>
                </div>
                </>
              )}
            </section>
          )}
          {view === "Overview" && (
            <>
              <section className="welcome-row">
                <div className="welcome-copy">
                  <p className="welcome-greeting">Hello, {user.name}!</p>
                  <h1>{greetingForHour(new Date().getHours())}, {firstName}.</h1>
                  <p className="muted">
                    A little progress each day leads you closer to your goals.
                  </p>
                </div>
                <button
                  className="button button-dark"
                  onClick={() => setTaskModal(true)}
                >
                  <Plus size={16} />
                  Add a deadline
                </button>
              </section>
              <section className="stats-grid">
                <Stat
                  label="COURSES"
                  value={data?.stats.courseCount ?? 0}
                  note="Enrolled"
                  className="stat-green"
                  icon={<BookOpen size={17} />}
                  onClick={() => openView("Courses")}
                />
                <Stat
                  label="OPEN TASKS"
                  value={data?.stats.openTasks ?? 0}
                  note="Before you start"
                  className="stat-lilac"
                  icon={<CheckCheck size={17} />}
                  onClick={() => openView("Planner")}
                />
                <Stat
                  label="STUDY TIME"
                  value={`${Math.floor((data?.stats.studyMinutes ?? 0) / 60)}h ${(data?.stats.studyMinutes ?? 0) % 60}m`}
                  note="This week"
                  className="stat-peach"
                  icon={<Clock3 size={17} />}
                  onClick={() => openView("Progress")}
                />
                <Stat
                  label="COURSE NOTES"
                  value={data?.stats.documents ?? 0}
                  note="To review"
                  className="stat-blue"
                  icon={<FileText size={17} />}
                  onClick={() => openView("Course Notes")}
                />
              </section>
              <div className="dashboard-grid">
                <div className="dashboard-left">
                  <section className="panel upcoming-panel">
                    <div className="panel-heading">
                      <div>
                        <p className="eyebrow">KEEP YOUR MOMENTUM</p>
                        <h2>Coming up</h2>
                      </div>
                      <button
                        className="text-button"
                        onClick={() => navigateToView("Planner")}
                      >
                        Open planner <ArrowUpRight size={15} />
                      </button>
                    </div>
                    {pending.length ? (
                      <div className="task-list">
                        {pending.slice(0, 5).map((task) => (
                          <div className="task-row" key={task.id}>
                            <button
                              className="task-check"
                              onClick={() => moveTask(task, "COMPLETED")}
                              aria-label={`Complete ${task.title}`}
                            >
                              <Check size={14} />
                            </button>
                            <span className="task-row-title">
                              {task.title}
                              <small>
                                {courses.find((item) => item.id === task.courseId)
                                  ?.code ?? "Personal"}
                              </small>
                            </span>
                            <span
                              className="priority-pill"
                              data-priority={task.priority.toLowerCase()}
                            >
                              {task.priority.toLowerCase()}
                            </span>
                            <span className="task-date">
                              {dateLabel(task.dueDate)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <EmptyState
                        title="Nothing due just yet"
                        body="Add your next deadline and keep the week in view."
                        action="Add a deadline"
                        onClick={() => setTaskModal(true)}
                      />
                    )}
                  </section>
                  <section className="semester-block">
                    <div className="semester-heading">
                      <div>
                        <p className="eyebrow">YOUR COURSE ACTIVITY</p>
                        <h2>Recently accessed</h2>
                      </div>
                      <span className="semester-summary">
                        {recentlyAccessedCourses.length} of 3 recent
                      </span>
                    </div>
                    {recentlyAccessedCourses.length ? (
                      <div className="semester-course-grid">
                        {recentlyAccessedCourses.map((course, index) => {
                          const courseDeadlines = pending.filter(
                            (task) => task.courseId === course.id,
                          ).length;
                          const courseBandColor =
                            course.color.toLowerCase() === "#2e7966"
                              ? semesterCoursePalette[
                                  index % semesterCoursePalette.length
                                ]
                              : course.color;
                          const latestNote = [...course.documents].sort(
                            (left, right) =>
                              Date.parse(right.uploadedAt) -
                              Date.parse(left.uploadedAt),
                          )[0];
                          const averageScore =
                            analytics?.courses.find(
                              (item) => item.id === course.id,
                            )?.averageScore ?? null;
                          const quizScore =
                            averageScore === null
                              ? 0
                              : Math.max(
                                  0,
                                  Math.min(100, Math.round(averageScore)),
                                );
                          return (
                            <button
                              className="semester-course"
                              key={course.id}
                              type="button"
                              style={{ backgroundColor: courseBandColor }}
                              onClick={() => {
                                void recordCourseAccess(course.id);
                                setCourseId(course.id);
                                setCourseDetailId(course.id);
                                navigateToView("Courses");
                              }}
                            >
                              <span
                                className="semester-course-thumbnail"
                                aria-hidden="true"
                              >
                                <BookOpen size={22} />
                              </span>
                              <span className="semester-course-copy">
                                <span className="semester-course-meta">
                                  <strong>{course.code}</strong>
                                  <span className="semester-note-badge">
                                    {course.documents.length}{" "}
                                    {course.documents.length === 1 ? "Note" : "Notes"}
                                  </span>
                                  <span
                                    className={`semester-deadline-badge ${courseDeadlines ? "" : "on-track"}`}
                                  >
                                    {courseDeadlines
                                      ? `${courseDeadlines} ${courseDeadlines === 1 ? "Deadline" : "Deadlines"}`
                                      : "On track"}
                                  </span>
                                </span>
                                <strong className="semester-course-title">
                                  {course.title}
                                </strong>
                              </span>
                              <span className="semester-note-preview">
                                <span className="semester-note-preview-heading">
                                  <FileText size={12} aria-hidden="true" />
                                  Latest note
                                </span>
                                <span className="semester-note-preview-title">
                                  {latestNote?.fileName ?? "No notes saved yet"}
                                </span>
                                <span className="semester-note-meter-row">
                                  <span>Quiz avg</span>
                                  <span
                                    className="semester-note-meter"
                                    role="meter"
                                    aria-label={`${course.code} average quiz score`}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={quizScore}
                                    aria-valuetext={
                                      averageScore === null
                                        ? "No quiz scores yet"
                                        : `${quizScore}% average quiz score`
                                    }
                                  >
                                    <span
                                      style={{ width: `${quizScore}%` }}
                                    />
                                  </span>
                                  <strong>
                                    {averageScore === null
                                      ? "—"
                                      : `${quizScore}%`}
                                  </strong>
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="semester-empty">
                        <p>
                          {courses.length
                            ? "Open a course to see it in your recent activity."
                            : "Add a course to start your course activity."}
                        </p>
                        <button
                          className="text-button"
                          onClick={() => navigateToView("Courses")}
                        >
                          {courses.length ? "Browse courses" : "Add a course"}{" "}
                          <ArrowUpRight size={14} />
                        </button>
                      </div>
                    )}
                  </section>
                </div>
                <section
                  className="panel focus-panel routine-panel"
                  aria-label="Weekly class routine"
                >
                  <section className="study-routine" aria-label="Weekly schedule">
                    <div className="study-routine-heading">
                      <div>
                        <p className="study-routine-eyebrow">WEEKLY CLASS ROUTINE</p>
                        <span>Classes that repeat each week</span>
                      </div>
                      <button
                        className="study-routine-action"
                        type="button"
                        onClick={openClassRoutineManager}
                      >
                        {classRoutines.length ? <Pencil size={13} /> : <Plus size={14} />}
                        {classRoutines.length ? "Edit routine" : "Set routine"}
                      </button>
                    </div>
                    {classRoutineLoading ? (
                      <p className="study-routine-state" role="status">
                        Loading your routine…
                      </p>
                    ) : classRoutineError ? (
                      <p className="study-routine-state study-routine-error" role="alert">
                        {classRoutineError}
                      </p>
                    ) : classRoutines.length ? (
                      <div className="study-routine-list">
                        {weekdays.map((day, weekday) => {
                          const meetings = classRoutines.filter(
                            (routine) => routine.weekday === weekday,
                          );
                          if (!meetings.length) return null;

                          return (
                            <div className="study-routine-day" key={day}>
                              <span className="study-routine-day-label">{day.slice(0, 3)}</span>
                              <div className="study-routine-meetings">
                                {meetings.map((routine) => (
                                  <div className="study-routine-meeting" key={routine.id}>
                                    <strong title={routine.courseTitle}>{routine.courseCode}</strong>
                                    <span>
                                      {routine.startTime}–{routine.endTime}
                                      {routine.location ? ` · ${routine.location}` : ""}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="study-routine-state">
                        Your weekly classes will appear here once you set your routine.
                      </p>
                    )}
                  </section>
                </section>
              </div>
            </>
          )}

          {view === "Courses" && (
            <section className="page-section courses-page">
              <PageTitle
                eyebrow={courseDetail ? courseDetail.code : "YOUR MATERIALS, TOGETHER"}
                title={courseDetail ? courseDetail.title : "Course spaces"}
                body={
                  courseDetail
                    ? "Study materials and files for this course."
                    : "Keep your notes close to the work they support."
                }
                className={courseDetail ? undefined : "courses-hero"}
              >
                {courseDetail ? (
                  <button
                    className="button button-outline"
                    onClick={() => setCourseDetailId(null)}
                  >
                    <ArrowDownLeft size={16} />
                    All courses
                  </button>
                ) : (
                  <button
                    className="button button-dark"
                    onClick={() => setCourseModal(true)}
                  >
                    <Plus size={16} />
                    Add a course
                  </button>
                )}
              </PageTitle>
              {courseDetail ? (
                <section className="panel course-detail">
                  <div className="panel-heading">
                    <div>
                      <p className="eyebrow">COURSE MATERIALS</p>
                      <h2>Study materials</h2>
                    </div>
                    <label className="button button-outline upload-label">
                      <Upload size={16} />
                      Upload notes
                      <input
                        type="file"
                        accept={DOCUMENT_FILE_ACCEPT}
                        onChange={(event) => upload(event.target.files?.[0])}
                      />
                    </label>
                    <label className="button button-outline upload-label">
                      <ClipboardList size={16} />
                      Parse syllabus
                      <input
                        type="file"
                        accept={DOCUMENT_FILE_ACCEPT}
                        onChange={(event) => uploadSyllabus(event.target.files?.[0])}
                      />
                    </label>
                  </div>
                  <div className="document-list">
                    {courseDetail.documents.length ? (
                      courseDetail.documents.map((doc) => (
                        <div className="document-row" key={doc.id}>
                          <button
                            className="document-open"
                            type="button"
                            disabled={readerLoading || deletingDocumentId !== null}
                            onClick={() => void openDocument(doc)}
                          >
                            <span className="doc-icon">
                              <FileText size={17} />
                            </span>
                            <span>
                              <strong>{doc.fileName}</strong>
                              <small>
                                {doc.characters?.toLocaleString() ?? ""}{" "}
                                characters - added {dateLabel(doc.uploadedAt)}
                              </small>
                            </span>
                            <ArrowUpRight size={16} className="doc-open" />
                          </button>
                          <button
                            className="document-delete"
                            type="button"
                            disabled={deletingDocumentId !== null}
                            onClick={() => void deleteDocument(doc)}
                            aria-label={`Delete ${doc.fileName}`}
                            title={`Delete ${doc.fileName}`}
                          >
                            {deletingDocumentId === doc.id ? (
                              <LoaderCircle className="spin" size={16} />
                            ) : (
                              <Trash2 size={16} />
                            )}
                          </button>
                        </div>
                      ))
                    ) : (
                      <EmptyState
                        title="No notes in this course"
                        body="Add lecture slides or notes to unlock grounded chat and study tools."
                        action="Upload notes"
                        onClick={() =>
                          document.getElementById("course-upload")?.click()
                        }
                      />
                    )}
                  </div>
                  <input
                    id="course-upload"
                    className="visually-hidden"
                    type="file"
                    accept={DOCUMENT_FILE_ACCEPT}
                    onChange={(event) => upload(event.target.files?.[0])}
                  />
                </section>
              ) : (
                <CourseGrid
                  courses={courses}
                  onChoose={(id) => {
                    void recordCourseAccess(id);
                    setCourseId(id);
                    setCourseDetailId(id);
                  }}
                  onAdd={() => setCourseModal(true)}
                  onDelete={(item) => void removeCourse(item)}
                  deletingCourseId={deletingCourseId}
                />
              )}
            </section>
          )}

          {view === "Course Notes" && (
            <section className="page-section notes-page">
              <PageTitle
                eyebrow="YOUR STUDY MATERIALS"
                title="Course Notes"
                body="Browse and open notes from all of your courses in one place."
                className="notes-hero"
              >
                <div className="notes-hero-actions">
                  <label className="notes-search">
                    <span className="visually-hidden">Filter course notes</span>
                    <Search size={16} aria-hidden="true" />
                    <input
                      type="search"
                      value={courseNotesSearch}
                      onChange={(event) => setCourseNotesSearch(event.target.value)}
                      placeholder="Filter notes..."
                    />
                    {courseNotesSearch && (
                      <button
                        type="button"
                        aria-label="Clear note filter"
                        onClick={() => setCourseNotesSearch("")}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </label>
                  <button
                    className="button notes-add-button"
                    type="button"
                    onClick={() => {
                      if (!courses.length) {
                        openView("Courses");
                        return;
                      }
                      setNoteUploadCourseId(courses[0].id);
                      setNoteUploadFile(null);
                      setNoteUploadOpen(true);
                    }}
                  >
                    <Plus size={16} />
                    Add note
                  </button>
                  <button
                    className="button notes-browse-button"
                    type="button"
                    onClick={() => openView("Courses")}
                  >
                    <BookOpen size={16} />
                    Browse courses
                  </button>
                </div>
              </PageTitle>
              {filteredCoursesWithNotes.length ? (
                <div className="notes-course-list">
                  {filteredCoursesWithNotes.map((course) => (
                    <section className="notes-course" key={course.id}>
                      <div className="notes-course-heading">
                        <h2>
                          <strong>{course.code}</strong>
                          <span aria-hidden="true">—</span>
                          {course.title}
                        </h2>
                        <span className="notes-count">
                          {course.documents.length}{" "}
                          {course.documents.length === 1 ? "note" : "notes"}
                        </span>
                      </div>
                      <div className="notes-document-list">
                        {course.documents.map((doc) => {
                          const extension = doc.fileName.includes(".")
                            ? (doc.fileName.split(".").pop()?.toLowerCase() ?? "file")
                            : "file";
                          return (
                            <div className="notes-document-row" key={doc.id}>
                              <button
                                className="notes-document-open"
                                type="button"
                                disabled={readerLoading}
                                onClick={() => void openDocument(doc, course.id)}
                              >
                                <span className="notes-file-badge" data-format={extension}>
                                  {extension.toUpperCase()}
                                </span>
                                <span className="notes-document-copy">
                                  <strong>{doc.fileName}</strong>
                                  <small>Added {dateLabel(doc.uploadedAt)}</small>
                                </span>
                                <span
                                  className="notes-miniature"
                                  data-format={extension}
                                  aria-hidden="true"
                                >
                                  <span className="notes-miniature-copy">
                                    <i />
                                    <i />
                                    <i />
                                    <i />
                                  </span>
                                  <span className="notes-miniature-visual">
                                    <i />
                                    <i />
                                    <i />
                                    <i />
                                  </span>
                                </span>
                                <span className="notes-document-arrow">
                                  <ArrowUpRight size={17} />
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              ) : coursesWithNotes.length ? (
                <div className="notes-empty-state">
                  <h3>No matching notes found</h3>
                  <p>Try a different title, course name, or course code.</p>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => setCourseNotesSearch("")}
                  >
                    Clear filter
                  </button>
                </div>
              ) : (
                <div className="course-empty notes-empty">
                  <div className="empty-icon">
                    <FileText size={21} />
                  </div>
                  <h3>No course notes yet</h3>
                  <p className="muted">
                    Upload notes to a course and they&apos;ll all appear here.
                  </p>
                  <button
                    className="button button-outline"
                    type="button"
                    onClick={() => openView("Courses")}
                  >
                    <BookOpen size={15} />
                    Browse courses
                  </button>
                </div>
              )}
            </section>
          )}

          {view === "Z-Chat" && (
            <section className="page-section zchat-page">
              <PageTitle
                eyebrow="GENERAL AI CHAT"
                title="Ask Z-Chat anything."
                body="Ask general questions, or select a course and its study materials for source-based answers."
                className="zchat-title-row"
              >
                <CourseSelect
                  label="OPTIONAL COURSE CONTEXT"
                  courses={courses}
                  value={chatCourseId}
                  onChange={(value) => {
                    setChatCourseId(value);
                    setChatDocumentSelection(null);
                    startNewChat();
                  }}
                />
              </PageTitle>
              {chatCourse && (
                <section className="study-sources chat-study-sources" aria-label="Course study materials">
                  <div className="study-sources-heading">
                    <div className="chat-study-source-content">
                      <span className="chat-study-source-icon"><BookOpen size={15} /></span>
                      <div className="chat-study-source-details">
                        <div className="chat-study-source-title">
                          <strong>Course Study Materials</strong>
                          <span>(Click to toggle source grounding)</span>
                        </div>
                        {chatCourse.documents.length ? (
                          <div className="study-source-list">
                            {chatCourse.documents.map((doc) => {
                              const selected = effectiveChatDocumentIds.includes(doc.id);
                              return (
                                <label
                                  className={`study-source-option ${selected ? "chat-source-active" : "chat-source-inactive"}`}
                                  key={doc.id}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    disabled={selected && effectiveChatDocumentIds.length === 1}
                                    onChange={(event) => {
                                      const next = new Set(effectiveChatDocumentIds);
                                      if (event.currentTarget.checked) next.add(doc.id);
                                      else next.delete(doc.id);
                                      setChatDocumentSelection({ courseId: chatCourse.id, documentIds: [...next] });
                                    }}
                                  />
                                  <span>{doc.fileName}</span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="study-sources-empty">No study materials in this course yet. Upload files to use them as chat sources.</p>
                        )}
                      </div>
                    </div>
                    <button
                      className="chat-clear-course"
                      type="button"
                      onClick={() => {
                        setChatCourseId("");
                        setChatDocumentSelection(null);
                        startNewChat();
                      }}
                    >
                      Clear course
                    </button>
                  </div>
                </section>
              )}
              <div className="chat-session-card">
                <div className="chat-head">
                  <div className="chat-context-label">
                    <span className="chat-status" />
                    <span className="chat-course-name">
                      {chatCourse ? `${chatCourse.code}: ${chatCourse.title}` : "General conversation"}
                    </span>
                    {chatCourse && (
                      <>
                        <span className="chat-context-separator" aria-hidden="true">•</span>
                        <strong className="chat-active-source-count">
                          {effectiveChatDocumentIds.length} {effectiveChatDocumentIds.length === 1 ? "Source" : "Sources"} Active
                        </strong>
                      </>
                    )}
                  </div>
                  <span className="grounded-tag">
                    <Sparkles size={13} />
                    {chatCourse ? "COURSE MATERIALS" : "GROQ AI"}
                  </span>
                </div>
                <div className="chat-history-tools">
                  <span className="chat-saved-note">Chats are saved to your account.</span>
                  {chatCourse && effectiveChatDocumentIds.length > 0 && (
                    <span className="chat-grounded-workspace">
                      <BookOpen size={12} />
                      Source-grounded study workspace
                    </span>
                  )}
                  <div className="chat-history-actions">
                    <select
                      className="chat-history-select"
                      aria-label="Open a saved chat"
                      value={chatSessionId ?? ""}
                      disabled={chatHistoryLoading || chatSending}
                      onChange={(event) => {
                        const sessionId = Number(event.currentTarget.value);
                        if (sessionId) void loadChatSession(sessionId);
                      }}
                    >
                      <option value="">
                        {chatHistoryLoading
                          ? "Loading saved chats…"
                          : chatSessions.length
                            ? `Saved chats (${chatSessions.length})`
                            : "No saved chats"}
                      </option>
                      {chatSessions.map((session) => (
                        <option key={session.id} value={session.id}>
                          {session.title}
                        </option>
                      ))}
                    </select>
                    <button
                      className="button button-outline"
                      type="button"
                      disabled={chatSending || chatHistoryLoading}
                      onClick={startNewChat}
                    >
                      <Plus size={14} /> New chat
                    </button>
                    <button
                      className="button button-outline"
                      type="button"
                      aria-label="Delete selected saved chat"
                      title="Delete selected saved chat"
                      disabled={!chatSessionId || deletingChatId !== null || chatSending || chatHistoryLoading}
                      onClick={() => {
                        const selected = chatSessions.find((session) => session.id === chatSessionId);
                        if (selected) void removeChatSession(selected);
                      }}
                    >
                      {deletingChatId === chatSessionId ? (
                        <LoaderCircle className="spin" size={14} />
                      ) : (
                        <Trash2 size={14} />
                      )}
                      Delete
                    </button>
                  </div>
                </div>
              </div>
              <div className="chat-workspace">
                <div className="chat-transcript">
                  {!messages.length ? (
                    <div className="chat-empty">
                      <div className="chat-mark">
                        <MessageSquareText size={23} />
                      </div>
                      <h2>What are you working through?</h2>
                      <p>
                        Ask anything. Select a course and study materials above to receive source-based answers.
                      </p>
                      <div className="prompt-chips">
                        <button
                          onClick={() =>
                            setQuestion(
                              "Can you explain this idea in simple terms?",
                            )
                          }
                        >
                          Explain a difficult idea simply
                        </button>
                        <button
                          onClick={() =>
                            setQuestion(
                              "What are a few ways I could approach this?",
                            )
                          }
                        >
                          Help me brainstorm
                        </button>
                      </div>
                    </div>
                  ) : (
                    messages.map((message, index) => (
                      <div
                        key={`${message.role}-${index}`}
                        className={`message message-${message.role}`}
                      >
                        <div
                          className={`message-avatar ${message.role === "user" && profilePhotoUrl ? "message-avatar-user-photo" : ""}`}
                          role={message.role === "user" && profilePhotoUrl ? "img" : undefined}
                          aria-label={message.role === "user" && profilePhotoUrl ? `${user.name} profile photo` : undefined}
                          style={message.role === "user" && profilePhotoUrl ? { backgroundImage: `url("${profilePhotoUrl}")` } : undefined}
                        >
                          {message.role === "assistant" ? (
                            <Image src="/z-chat-logo.png" alt="Z-Chat assistant" width={30} height={30} unoptimized />
                          ) : (
                            !profilePhotoUrl && user.name.slice(0, 1).toUpperCase()
                          )}
                        </div>
                        <div className="message-body">
                          <p>
                            {message.role === "assistant"
                              ? displayAssistantText(message.text)
                              : message.text}
                          </p>
                          {message.attachmentName && (
                            <div className="chat-message-attachment">
                              <Paperclip size={13} />
                              <span>{message.attachmentName}</span>
                              {message.attachmentTruncated && <small>text truncated</small>}
                            </div>
                          )}
                          {message.citations?.map((citation, i) => citation.url ? (
                            <article className="citation citation-web" key={`${citation.url}-${i}`}>
                              <div><Globe2 size={14} /><strong>Web source</strong></div>
                              <a href={citation.url} target="_blank" rel="noreferrer">{citation.title || citation.url}<ArrowUpRight size={12} /></a>
                            </article>
                          ) : (
                            <article className="citation" key={`${citation.fileName}-${i}`}>
                              <div><FileText size={14} /><strong>{citation.fileName}</strong><span>p. {citation.page}</span></div>
                              <p>{citation.snippet}</p>
                            </article>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                  {chatSending && (
                    <div className="message message-assistant chat-thinking" role="status" aria-live="polite">
                      <div className="message-avatar">
                        <Image src="/z-chat-logo.png" alt="Z-Chat assistant" width={30} height={30} unoptimized />
                      </div>
                      <div className="message-body">
                        <p><LoaderCircle className="spin" size={14} /> {chatCourse ? "Checking your notes and searching the webâ€¦" : "Thinkingâ€¦"}</p>
                      </div>
                    </div>
                  )}
                </div>
                {chatAttachment && (
                  <div className="chat-attachment-preview" role="status">
                    <Paperclip size={15} />
                    <span title={chatAttachment.name}>{chatAttachment.name}</span>
                    <button
                      type="button"
                      aria-label="Remove attached file"
                      title="Remove file"
                      disabled={chatSending}
                      onClick={() => setChatAttachment(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
                <form className="chat-compose" onSubmit={ask}>
                  <button
                    className="chat-attach-button"
                    type="button"
                    aria-label="Attach a file"
                    title="Attach a file"
                    disabled={chatSending}
                    onClick={() => chatAttachmentInputRef.current?.click()}
                  >
                    <Paperclip size={17} />
                  </button>
                  <input
                    ref={chatAttachmentInputRef}
                    className="visually-hidden"
                    type="file"
                    accept={DOCUMENT_FILE_ACCEPT}
                    aria-label="Choose a file to attach"
                    disabled={chatSending}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (!file) return;
                      if (file.size > 20 * 1024 * 1024) {
                        setError("File must be 20 MB or smaller");
                        return;
                      }
                      setError("");
                      setChatAttachment(file);
                    }}
                  />
                  <input
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    placeholder="Ask Z-Chat anythingâ€¦"
                    aria-label="Ask Z-Chat a question"
                    disabled={chatSending}
                  />
                  <button
                    aria-label="Send question"
                    disabled={!question.trim() || chatSending}
                  >
                    {chatSending ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}
                  </button>
                </form>
              </div>
            </section>
          )}

          {view === "Z-Study" && (
            <section className="page-section zstudy-page">
              <PageTitle
                eyebrow="TURN NOTES INTO PRACTICE"
                title="Study, actively."
                body="Turn your course materials into source-based flashcards, practice quizzes, and concise key takeaways."
                className="zstudy-hero"
              >
                <div className="zstudy-hero-tools">
                  <CourseSelect
                    label="ACTIVE COURSE SPACE"
                    courses={courses}
                    value={courseId}
                    onChange={(value) => {
                      if (value !== courseId) {
                        setAsset(null);
                        setClearedStudyView(null);
                      }
                      setCourseId(value);
                      setStudyDocumentSelection(null);
                    }}
                  />
                  {course && (
                    <div className="zstudy-mastery-card">
                      <div
                        className="zstudy-mastery-ring"
                        role="img"
                        aria-label={
                          courseQuizAverage === null
                            ? "No quiz average yet"
                            : `${courseQuizPercent}% quiz average`
                        }
                      >
                        <svg viewBox="0 0 48 48" aria-hidden="true">
                          <circle className="zstudy-ring-track" cx="24" cy="24" r="19" />
                          <circle
                            className="zstudy-ring-value"
                            cx="24"
                            cy="24"
                            r="19"
                            strokeDasharray="119.38"
                            strokeDashoffset={119.38 * (1 - courseQuizPercent / 100)}
                          />
                        </svg>
                        <span>{courseQuizAverage === null ? "—" : `${courseQuizPercent}%`}</span>
                      </div>
                      <div className="zstudy-mastery-copy">
                        <span>QUIZ AVERAGE</span>
                        <strong>
                          {courseQuizAverage === null ? "No score yet" : `${course.quizCount} ${course.quizCount === 1 ? "quiz" : "quizzes"}`}
                        </strong>
                        <small>{course.documents.length} source {course.documents.length === 1 ? "file" : "files"}</small>
                      </div>
                    </div>
                  )}
                </div>
              </PageTitle>
              <div className="study-layout zstudy-workbench">
                <div className="study-options">
                  <div
                    className="mode-tabs"
                    role="tablist"
                    aria-label="Study format"
                  >
                    {(
                      [
                        ["flashcards", "Flashcards"],
                        ["quiz", "Practice quiz"],
                        ["summary", "Key takeaways"],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        role="tab"
                        aria-selected={studyMode === mode}
                        className={studyMode === mode ? "mode-active" : ""}
                        key={mode}
                        onClick={() => {
                          setStudyMode(mode);
                          setClearedStudyView(null);
                          setAsset(
                            visibleStudyMaterials.find((material) => material.kind === mode) ?? null,
                          );
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <section className="study-sources" aria-label="Study source files">
                    <div className="study-sources-heading">
                      <div>
                        <p className="eyebrow">STUDY FROM</p>
                        <strong>Choose source files</strong>
                      </div>
                      <div className="study-source-actions">
                        <button
                          type="button"
                          onClick={() => setStudyDocumentSelection(null)}
                          disabled={!course?.documents.length || selectedStudyDocumentIds.length === course.documents.length}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (course) setStudyDocumentSelection({ courseId: course.id, documentIds: [] });
                          }}
                          disabled={!selectedStudyDocumentIds.length}
                        >
                          None
                        </button>
                      </div>
                    </div>
                    {course?.documents.length ? (
                      <>
                        <div className="zstudy-source-upload-row">
                          <span>{selectedStudyDocumentIds.length} of {course.documents.length} selected</span>
                          <button
                            type="button"
                            onClick={() => {
                              setNoteUploadCourseId(course.id);
                              setNoteUploadFile(null);
                              setNoteUploadOpen(true);
                            }}
                          >
                            <Plus size={13} />
                            Upload new note
                          </button>
                        </div>
                        <div className="study-source-list">
                          {course.documents.map((doc) => (
                            <label
                              className={`study-source-option zstudy-source-option ${selectedStudyDocumentIds.includes(doc.id) ? "source-selected" : ""}`}
                              key={doc.id}
                            >
                              <input
                                type="checkbox"
                                checked={selectedStudyDocumentIds.includes(doc.id)}
                                onChange={(event) => {
                                  const next = new Set(selectedStudyDocumentIds);
                                  if (event.currentTarget.checked) next.add(doc.id);
                                  else next.delete(doc.id);
                                  setStudyDocumentSelection({ courseId: course.id, documentIds: [...next] });
                                }}
                              />
                              <span className="zstudy-source-file-icon"><FileText size={17} /></span>
                              <span className="zstudy-source-copy">
                                <strong>{doc.fileName}</strong>
                                <small>{doc.fileName.split(".").pop()?.toUpperCase() || "FILE"} · Course material</small>
                              </span>
                              {selectedStudyDocumentIds.includes(doc.id) && <Check size={16} className="zstudy-source-selected" />}
                            </label>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="zstudy-no-sources">
                        <p className="study-sources-empty">Upload notes to choose study sources.</p>
                        {course && (
                          <button
                            type="button"
                            onClick={() => {
                              setNoteUploadCourseId(course.id);
                              setNoteUploadFile(null);
                              setNoteUploadOpen(true);
                            }}
                          >
                            <Plus size={14} /> Upload a note
                          </button>
                        )}
                      </div>
                    )}
                    {!selectedStudyDocumentIds.length && course?.documents.length ? (
                      <p className="study-sources-empty">Select at least one file to generate study material.</p>
                    ) : null}
                  </section>
                  <div className="zstudy-generation">
                    <div className="study-prompt">
                      <span className="study-spark">
                        <Sparkles size={20} />
                      </span>
                      <p className="eyebrow">SOURCE-BASED REVIEW</p>
                      <h2>
                        {studyMode === "flashcards"
                          ? "Recall the important bits."
                          : studyMode === "quiz"
                            ? "Check what has stuck."
                            : "See the big picture."}
                      </h2>
                      <p className="muted">
                        {studyMode === "flashcards"
                          ? "Turn key passages into a set of quick prompts and answers."
                          : studyMode === "quiz"
                            ? "Test yourself with review questions drawn from your notes."
                            : "Pull the central ideas into a concise review sheet."}
                      </p>
                      <button
                        className="button button-dark generate-button"
                        onClick={generate}
                        disabled={busy || !course?.documents.length || !selectedStudyDocumentIds.length}
                      >
                        {busy ? (
                          <LoaderCircle className="spin" size={17} />
                        ) : (
                          <Sparkles size={16} />
                        )}
                        {studyMode === "flashcards"
                          ? "Make flashcards"
                          : studyMode === "quiz"
                            ? "Build practice quiz"
                            : "Create key takeaways"}
                      </button>
                      {!course?.documents.length && (
                        <small className="under-button">
                          Add notes to this course first.
                        </small>
                      )}
                    </div>
                  </div>
                </div>
                <div className="asset-area zstudy-asset-area">
                  <div className="study-saved-tools">
                    <label>
                      <span>Study history · All courses</span>
                      <select
                        aria-label="Open a saved study set from any course or study format"
                        value={
                          activeAsset?.id
                            ? `${activeAsset.kind}:${activeAsset.id}`
                            : ""
                        }
                        disabled={
                          studyMaterialsLoading ||
                          !visibleStudyMaterials.length
                        }
                        onChange={(event) => {
                          const selected = visibleStudyMaterials.find(
                            (material) => `${material.kind}:${material.id}` === event.currentTarget.value,
                          );
                          setClearedStudyView(null);
                          if (selected) {
                            setCourseId(selected.courseId);
                            setStudyMode(selected.kind);
                          }
                          setAsset(selected ?? null);
                        }}
                      >
                        <option value="">
                          {studyMaterialsLoading
                            ? "Loading study history…"
                            : visibleStudyMaterials.length
                              ? "Select a saved set"
                              : "No saved study sets yet"}
                        </option>
                        {visibleStudyMaterials
                          .map((material) => (
                            <option key={`${material.kind}:${material.id}`} value={`${material.kind}:${material.id}`}>
                              {material.kind === "quiz"
                                ? "Quiz"
                                : material.kind === "summary"
                                  ? "Takeaways"
                                  : "Flashcards"}{" "}
                                · {material.courseCode} · {material.title} · {dateLabel(material.createdAt)}
                            </option>
                          ))}
                      </select>
                    </label>
                    {activeAsset?.kind === studyMode && activeAsset.id && (
                      <button
                        className="button button-outline"
                        type="button"
                        aria-label="Delete this saved study set"
                        disabled={
                          deletingStudyMaterialKey === `${activeAsset.kind}:${activeAsset.id}`
                        }
                        onClick={() => {
                          const selected = visibleStudyMaterials.find(
                            (material) =>
                              material.id === activeAsset.id &&
                              material.kind === activeAsset.kind,
                          );
                          if (selected) void removeStudyMaterial(selected);
                        }}
                      >
                        {deletingStudyMaterialKey === `${activeAsset.kind}:${activeAsset.id}` ? (
                          <LoaderCircle className="spin" size={14} />
                        ) : (
                          <Trash2 size={14} />
                        )}
                        Delete
                      </button>
                    )}
                    {visibleStudyMaterials.length > 0 && (
                      <button
                        className="button button-outline"
                        type="button"
                        aria-label={`${newStudySetLabel}; keep saved study sets in history`}
                        disabled={busy || deletingStudyMaterialKey !== null}
                        onClick={startNewStudySet}
                      >
                        <Plus size={14} />
                        {newStudySetLabel}
                      </button>
                    )}
                  </div>
                  {activeAsset ? (
                    <StudyResult
                      key={`${activeAsset.kind ?? studyMode}:${activeAsset.id ?? "current"}`}
                      asset={activeAsset}
                      mode={studyMode}
                      onSubmitQuiz={submitStudyQuiz}
                    />
                  ) : (
                    <div className="asset-placeholder">
                      <div className="placeholder-pages">
                        <span />
                        <span />
                        <span />
                      </div>
                      <p className="eyebrow">YOUR STUDY SET WILL APPEAR HERE</p>
                      <h3>Practice beats rereading.</h3>
                      <p className=" muted">
                        Create a set from {course ? <><strong>{course.code}</strong> notes</> : "your course notes"}, then work through flashcards, quizzes, and key takeaways at your own pace.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {view === "Planner" && (
            <section className="page-section planner-page">
              <PageTitle
                eyebrow="ONE THING AT A TIME"
                title="Your planner"
                body="A clear view of the next steps across your courses."
                className="planner-title"
              >
                <div className="planner-header-actions">
                  <button
                    className="button button-outline"
                    disabled={!courseId}
                    onClick={() => setPlanModal(true)}
                  >
                    <Sparkles size={15} />
                    Build exam plan
                  </button>
                  {generatedPlanCourses.length > 0 && (
                    <div className="planner-remove-plan">
                      <CourseSelect
                        label="GENERATED PLAN"
                        courses={generatedPlanCourses}
                        value={selectedPlanCourseId}
                        onChange={setPlanCourseToRemove}
                      />
                      <button
                        className="button button-outline planner-remove-button"
                        type="button"
                        disabled={
                          !selectedPlanCourseId ||
                          deletingTaskId !== null ||
                          deletingPlanCourseId !== null
                        }
                        onClick={() => void removeStudyPlan()}
                      >
                        {deletingPlanCourseId === selectedPlanCourseId ? (
                          <LoaderCircle className="spin" size={15} />
                        ) : (
                          <Trash2 size={15} />
                        )}
                        Remove plan
                      </button>
                    </div>
                  )}
                  <button
                    className="button button-dark"
                    onClick={() => setTaskModal(true)}
                  >
                    <Plus size={16} />
                    Add a deadline
                  </button>
                </div>
              </PageTitle>
              <div className="planner-filter-bar">
                <div className="planner-course-filters" role="group" aria-label="Filter deadlines by course">
                  <button
                    className={plannerCourseFilter === "all" ? "planner-course-filter active" : "planner-course-filter"}
                    type="button"
                    aria-pressed={plannerCourseFilter === "all"}
                    onClick={() => setPlannerCourseFilter("all")}
                  >
                    All courses <span>({tasks.length})</span>
                  </button>
                  {courses.map((item) => {
                    const count = tasks.filter((task) => task.courseId === item.id).length;
                    const active = plannerCourseFilter === item.id;
                    return (
                      <button
                        className={active ? "planner-course-filter active" : "planner-course-filter"}
                        type="button"
                        aria-pressed={active}
                        key={item.id}
                        onClick={() => setPlannerCourseFilter(item.id)}
                      >
                        {item.code} <span>({count})</span>
                      </button>
                    );
                  })}
                </div>
                <div className="planner-filter-controls">
                  <label className="planner-search">
                    <Search size={15} aria-hidden="true" />
                    <span className="visually-hidden">Search deadlines, courses, or dates</span>
                    <input
                      type="search"
                      value={plannerSearch}
                      placeholder="Search tasks or dates..."
                      onChange={(event) => setPlannerSearch(event.target.value)}
                    />
                    {plannerSearch && (
                      <button
                        type="button"
                        aria-label="Clear deadline search"
                        onClick={() => setPlannerSearch("")}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </label>
                  <div className="planner-view-toggle" role="group" aria-label="Planner view">
                    <button
                      className={plannerLayout === "board" ? "active" : ""}
                      type="button"
                      aria-pressed={plannerLayout === "board"}
                      onClick={() => setPlannerLayout("board")}
                    >
                      Board
                    </button>
                    <button
                      className={plannerLayout === "timeline" ? "active" : ""}
                      type="button"
                      aria-pressed={plannerLayout === "timeline"}
                      onClick={() => setPlannerLayout("timeline")}
                    >
                      Timeline
                    </button>
                  </div>
                  <button
                    className={`planner-sync-button planner-sync-${plannerSyncState}`}
                    type="button"
                    disabled={plannerSyncState === "checking"}
                    onClick={() => void checkPlannerSync()}
                  >
                    {plannerSyncState === "checking" ? (
                      <LoaderCircle className="spin" size={14} />
                    ) : plannerSyncState === "online" ? (
                      <Check size={14} />
                    ) : plannerSyncState === "offline" ? (
                      <X size={14} />
                    ) : (
                      <Clock3 size={14} />
                    )}
                    Sync status
                  </button>
                </div>
              </div>
              {plannerSyncMessage && (
                <p
                  className={`planner-sync-message planner-sync-message-${plannerSyncState}`}
                  role="status"
                >
                  {plannerSyncMessage}
                </p>
              )}
              {filteredPlannerTasks.length ? plannerLayout === "board" ? (
                <div className="planner-board">
                  {(
                    [
                      ["TODO", "To do"],
                      ["IN_PROGRESS", "In progress"],
                      ["COMPLETED", "Done"],
                    ] as const
                  ).map(([status, label]) => {
                    const columnTasks = filteredPlannerTasks.filter((task) => task.status === status);
                    return (
                      <section
                        className={`planner-column${plannerDropTarget === status ? " lane-drop-active" : ""}`}
                        key={status}
                        onDragOver={(event) => {
                          event.preventDefault();
                          setPlannerDropTarget(status);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const draggedTask = tasks.find((task) => task.id === draggedTaskId);
                          if (draggedTask) void moveTask(draggedTask, status);
                          setDraggedTaskId(null);
                          setPlannerDropTarget(null);
                        }}
                      >
                        <div className="column-heading">
                          <span>{label}</span>
                          <span>{columnTasks.length}</span>
                        </div>
                        {columnTasks.length ? columnTasks.map((task) => (
                          <article
                            className="planner-task"
                            key={task.id}
                            draggable={status !== "COMPLETED"}
                            onDragStart={() => setDraggedTaskId(task.id)}
                            onDragEnd={() => {
                              setDraggedTaskId(null);
                              setPlannerDropTarget(null);
                            }}
                          >
                            <span
                              className={`planner-task-accent priority-${task.priority.toLowerCase()}`}
                              aria-hidden="true"
                            />
                            <div className="planner-task-top">
                              <span className="planner-task-course">
                                {courses.find((item) => item.id === task.courseId)?.code ?? "Personal"}
                              </span>
                              <time className="planner-task-date" dateTime={task.dueDate}>
                                <CalendarDays size={13} />
                                {dateLabel(task.dueDate)}
                              </time>
                            </div>
                            <h3 className={status === "COMPLETED" ? "planner-task-title completed" : "planner-task-title"}>
                              {task.title}
                            </h3>
                            <div className="task-actions">
                              {status !== "TODO" && (
                                <button type="button" onClick={() => void moveTask(task, "TODO")}>
                                  <ArrowDownLeft size={14} />
                                  To do
                                </button>
                              )}
                              {status === "TODO" && (
                                <button type="button" onClick={() => void moveTask(task, "IN_PROGRESS")}>
                                  Start <ArrowUpRight size={14} />
                                </button>
                              )}
                              {status !== "COMPLETED" && (
                                <button type="button" onClick={() => void moveTask(task, "COMPLETED")}>
                                  <Check size={14} />
                                  Done
                                </button>
                              )}
                              {task.courseId !== null && (
                                <button
                                  className="planner-study-button"
                                  type="button"
                                  onClick={() => {
                                    if (courseId !== task.courseId) {
                                      setAsset(null);
                                    }
                                    setCourseId(task.courseId ?? "");
                                    openView("Z-Study");
                                  }}
                                >
                                  Study <ArrowUpRight size={13} />
                                </button>
                              )}
                              <button
                                className="task-delete-button"
                                type="button"
                                disabled={deletingTaskId !== null || deletingPlanCourseId !== null}
                                onClick={() => void removeTask(task)}
                                aria-label={`Remove ${task.title} from planner`}
                                title="Remove from planner"
                              >
                                {deletingTaskId === task.id ? (
                                  <LoaderCircle className="spin" size={14} />
                                ) : (
                                  <Trash2 size={14} />
                                )}
                              </button>
                            </div>
                          </article>
                        )) : (
                          <p className="planner-column-empty">Drop a task here or add a new deadline.</p>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <section className="planner-timeline">
                  {(
                    [
                      ["TODO", "Upcoming · To do"],
                      ["IN_PROGRESS", "In progress"],
                      ["COMPLETED", "Completed · Done"],
                    ] as const
                  ).map(([status, label]) => {
                    const groupTasks = filteredPlannerTasks
                      .filter((task) => task.status === status)
                      .sort((left, right) => Date.parse(left.dueDate) - Date.parse(right.dueDate));
                    if (!groupTasks.length) return null;
                    return (
                      <section className="planner-timeline-group" key={status}>
                        <div className="planner-timeline-group-heading">
                          <h2>{label}</h2>
                          <span>{groupTasks.length}</span>
                        </div>
                        <div className="planner-timeline-list">
                          {groupTasks.map((task) => {
                            const taskCourse = courses.find((item) => item.id === task.courseId);
                            return (
                              <article className="planner-timeline-item" key={task.id}>
                                <div className={`planner-timeline-priority priority-${task.priority.toLowerCase()}`} />
                                <div className="planner-timeline-main">
                                  <div className="planner-timeline-task-heading">
                                    <h3 className={task.status === "COMPLETED" ? "completed" : ""}>
                                      {task.title}
                                    </h3>
                                  </div>
                                  <div className="planner-timeline-meta">
                                    <span>{taskCourse?.code ?? "Personal"}</span>
                                    <span>
                                      Due <time dateTime={task.dueDate}>{dateLabel(task.dueDate)}</time>
                                    </span>
                                    <span className={`planner-priority-label priority-text-${task.priority.toLowerCase()}`}>
                                      {task.priority.toLowerCase()} priority
                                    </span>
                                  </div>
                                </div>
                                <div className="planner-timeline-actions">
                                  {task.courseId !== null && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (courseId !== task.courseId) {
                                          setAsset(null);
                                        }
                                        setCourseId(task.courseId ?? "");
                                        openView("Z-Study");
                                      }}
                                    >
                                      Study in Z-Study <ArrowUpRight size={13} />
                                    </button>
                                  )}
                                  {task.status !== "COMPLETED" ? (
                                    <button type="button" onClick={() => void moveTask(task, "COMPLETED")}>
                                      <Check size={14} /> Done
                                    </button>
                                  ) : (
                                    <button type="button" onClick={() => void moveTask(task, "TODO")}>
                                      <ArrowDownLeft size={14} /> Reopen
                                    </button>
                                  )}
                                  <button
                                    className="planner-timeline-delete"
                                    type="button"
                                    disabled={deletingTaskId !== null || deletingPlanCourseId !== null}
                                    onClick={() => void removeTask(task)}
                                    aria-label={`Remove ${task.title} from planner`}
                                    title="Remove deadline"
                                  >
                                    {deletingTaskId === task.id ? <LoaderCircle className="spin" size={14} /> : <Trash2 size={14} />}
                                  </button>
                                </div>
                              </article>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </section>
              ) : (
                <div className="planner-empty">
                  <EmptyState
                    title={tasks.length ? "No deadlines match your filters" : "Your planner is clear"}
                    body={tasks.length ? "Try another course or search term, or clear the current filters." : "Add an assignment or exam date to start building your week."}
                    action={tasks.length ? "Clear filters" : "Add a deadline"}
                    onClick={() => {
                      if (tasks.length) {
                        setPlannerCourseFilter("all");
                        setPlannerSearch("");
                      } else {
                        setTaskModal(true);
                      }
                    }}
                  />
                </div>
              )}
            </section>
          )}

          {view === "Progress" && (
            <section className="page-section progress-page">
              <PageTitle
                eyebrow="YOUR LEARNING SNAPSHOT"
                title="Your progress"
                body="A clear record of your study time and course activity."
                className="progress-page-title"
              >
                <div className="progress-title-actions">
                  <button
                    className="button button-outline progress-refresh-button"
                    type="button"
                    onClick={() => void loadAnalytics()}
                    disabled={analyticsLoading}
                  >
                    {analyticsLoading ? (
                      <LoaderCircle className="spin" size={15} />
                    ) : (
                      <BarChart3 size={15} />
                    )}
                    Refresh
                  </button>
                  <button
                    className="button button-dark progress-session-button"
                    type="button"
                    onClick={() => void logSession()}
                    disabled={!courseId}
                    title={courseId ? "Log 25 minutes for the selected course" : "Add a course before logging study time"}
                  >
                    <Plus size={16} />
                    Log study time
                  </button>
                </div>
              </PageTitle>

              <section className="progress-kpi-strip" aria-label="Progress summary">
                <article className="progress-kpi">
                  <span className="progress-kpi-label">
                    <span className="progress-kpi-dot progress-kpi-dot-blue" />
                    Study streak
                  </span>
                  <strong>{analytics?.streakDays ?? 0} days</strong>
                  <small>{analytics?.streakDays ? "Active consecutive study days" : "Log a session to begin"}</small>
                </article>
                <article className="progress-kpi">
                  <span className="progress-kpi-label">
                    <span className="progress-kpi-dot progress-kpi-dot-amber" />
                    Study this week
                  </span>
                  <strong>{Math.floor(progressStudyMinutes / 60)}h {progressStudyMinutes % 60}m</strong>
                  <small>From logged study sessions</small>
                </article>
                <article className="progress-kpi">
                  <span className="progress-kpi-label">
                    <span className="progress-kpi-dot progress-kpi-dot-green" />
                    Quiz average
                  </span>
                  <strong>{averageScore === null ? "—" : `${averageScore}%`}</strong>
                  <small>
                    {totalQuizAttempts
                      ? `From ${totalQuizAttempts} scored ${totalQuizAttempts === 1 ? "attempt" : "attempts"}`
                      : "No quiz attempts yet"}
                  </small>
                </article>
              </section>

              <div className="progress-detail-grid">
                <section className="progress-rhythm">
                  <div className="progress-section-heading">
                    <div>
                      <span>Last seven days</span>
                      <h2>Study rhythm</h2>
                    </div>
                    <span>{progressStudyMinutes} min total</span>
                  </div>
                  {analytics?.dailyStudy.length ? (
                    <div className="progress-week-bars" role="img" aria-label="Study minutes logged for the last seven days">
                      {analytics.dailyStudy.map((day) => {
                        const weekday = new Date(`${day.date}T12:00:00`).toLocaleDateString("en-US", {
                          weekday: "short",
                        });
                        const barHeight = day.minutes
                          ? Math.max(8, (day.minutes / progressChartMax) * 100)
                          : 6;
                        return (
                          <div className="progress-day" key={day.date} title={`${weekday}: ${day.minutes} minutes`}>
                            <strong>{day.minutes}</strong>
                            <span className="progress-bar-track">
                              <span
                                className={day.minutes ? "progress-bar-fill" : "progress-bar-fill is-empty"}
                                style={{ height: `${barHeight}%` }}
                              />
                            </span>
                            <small>{weekday}</small>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="progress-card-empty" role="status">
                      {analyticsLoading ? "Loading study activity..." : "Study time logged during the last seven days will appear here."}
                    </p>
                  )}
                  <p className="progress-rhythm-note">Daily totals are based on your recorded study sessions.</p>
                </section>

                <section className="progress-mastery">
                  <div className="progress-section-heading">
                    <div>
                      <span>By course</span>
                      <h2>Mastery signals</h2>
                    </div>
                    <span>Quiz averages and study time</span>
                  </div>
                  <div className="progress-course-list">
                    {analytics?.courses.map((item) => {
                      const courseInfo = courses.find((candidate) => candidate.id === item.id);
                      const hasNotes = Boolean(courseInfo?.documents.length);
                      const score = item.averageScore === null
                        ? 0
                        : Math.max(0, Math.min(100, Math.round(item.averageScore)));
                      return (
                        <article className="progress-course-row" key={item.id}>
                          <div className="progress-course-main">
                            <div className="progress-course-heading">
                              <div>
                                <strong>{item.code}</strong>
                                <span title={item.title}>{item.title}</span>
                              </div>
                            </div>
                            <div className="progress-course-scoreline">
                              <div
                                className="progress-course-meter"
                                role="progressbar"
                                aria-label={`${item.code} average quiz score`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={score}
                                aria-valuetext={item.averageScore === null ? "No quiz scores yet" : `${score}%`}
                              >
                                <span style={{ width: `${score}%` }} />
                              </div>
                              <strong className="progress-course-score">
                                {item.averageScore === null ? "—" : `${score}%`}
                              </strong>
                              <small>{item.studyMinutes}m</small>
                            </div>
                            <small>
                              {item.averageScore === null
                                ? "No quiz scores yet"
                                : `${item.quizAttempts} ${item.quizAttempts === 1 ? "quiz" : "quizzes"}`}
                            </small>
                          </div>
                          <button
                            className="progress-practice-button"
                            type="button"
                            onClick={() => {
                              if (courseId !== item.id) {
                                setAsset(null);
                              }
                              setCourseId(item.id);
                              if (hasNotes) {
                                openView("Z-Study");
                              } else {
                                openView("Course Notes");
                              }
                            }}
                            title={hasNotes ? "Practice with this course's notes" : "Add course notes"}
                          >
                            {hasNotes ? "Practice" : "Add notes"}
                            <ArrowUpRight size={14} />
                          </button>
                        </article>
                      );
                    })}
                    {analyticsLoading && !analytics && (
                      <p className="progress-card-empty" role="status">Loading course progress...</p>
                    )}
                    {!analyticsLoading && analytics && analytics.courses.length === 0 && (
                      <p className="progress-card-empty">
                        Add a course to start tracking your study activity.
                      </p>
                    )}
                    {!analyticsLoading && !analytics && (
                      <p className="progress-card-empty">
                        Progress data could not be loaded. Use Refresh to try again.
                      </p>
                    )}
                  </div>
                </section>
              </div>
            </section>
          )}
        </div>
      </main>
      {readerMaterial && (
        <div
          className="reader-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) void closeReader();
          }}
        >
          <section
            className="reader-modal"
            ref={readerModalRef}
            style={
              !readerIsFullscreen && readerResizeFrame
                ? {
                    position: "fixed",
                    left: readerResizeFrame.left,
                    top: readerResizeFrame.top,
                    width: readerResizeFrame.width,
                    height: readerResizeFrame.height,
                  }
                : undefined
            }
            role="dialog"
            aria-modal="true"
            aria-label={`Reading ${readerMaterial.fileName}`}
          >
            <header className="reader-heading">
              <div>
                <p className="eyebrow">STUDY MATERIAL</p>
                <h2>{readerMaterial.fileName}</h2>
              </div>
              <div className="reader-tools">
                {readerOriginalUrl && (
                  <a
                    className="reader-download"
                    href={readerOriginalUrl}
                    download={readerMaterial.fileName}
                    aria-label="Download original file"
                    title="Download original file"
                  >
                    <Download size={16} />
                  </a>
                )}
                <button
                  className="reader-fullscreen"
                  type="button"
                  onClick={() => void toggleReaderFullscreen()}
                  aria-label={readerIsFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  title={readerIsFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                >
                  {readerIsFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                </button>
                <span className="reader-timer" aria-live="off">
                  <Clock3 size={16} />
                  {formatDuration(readerElapsedSeconds)}
                </span>
                <button
                  className="reader-close"
                  type="button"
                  onClick={() => void closeReader()}
                  aria-label="Close reader and log study time"
                  title="Close and log study time"
                >
                  <X size={18} />
                </button>
              </div>
            </header>
            <div
              className={
                readerIsPptx
                  ? "reader-content reader-content-pptx"
                  : "reader-content"
              }
            >
              {readerOriginalType === "application/pdf" && readerOriginalUrl ? (
                <iframe
                  className="reader-pdf"
                  src={`${readerOriginalUrl}#navpanes=0`}
                  title={readerMaterial.fileName}
                />
              ) : readerOriginalType.startsWith("image/") && readerOriginalUrl ? (
                <img className="reader-image" src={readerOriginalUrl} alt={readerMaterial.fileName} />
              ) : readerIsPptx && readerOriginalUrl ? (
                <div className="reader-pptx-viewer">
                  <div className="reader-pptx-controls">
                    <button
                      type="button"
                      aria-label="Previous slide"
                      disabled={!readerPptxSlideCount || readerPptxSlide === 0}
                      onClick={() =>
                        setReaderPptxSlide((slide) => Math.max(0, slide - 1))
                      }
                    >
                      <ChevronLeft size={16} />
                      Previous
                    </button>
                    <span aria-live="polite">
                      {readerPptxError
                        ? "Slide preview unavailable"
                        : readerPptxSlideCount
                          ? `Slide ${readerPptxSlide + 1} of ${readerPptxSlideCount}`
                          : "Loading slides…"}
                    </span>
                    <button
                      type="button"
                      aria-label="Next slide"
                      disabled={
                        !readerPptxSlideCount ||
                        readerPptxSlide >= readerPptxSlideCount - 1
                      }
                      onClick={() =>
                        setReaderPptxSlide((slide) =>
                          Math.min(readerPptxSlideCount - 1, slide + 1),
                        )
                      }
                    >
                      Next
                      <ChevronRight size={16} />
                    </button>
                  </div>
                  {readerPptxError ? (
                    <div className="reader-pptx-fallback" role="alert">
                      <p>
                        Could not render the original slides: {readerPptxError}.
                        Showing extracted text instead.
                      </p>
                      {readerMaterial.pages.map((page) => (
                        <article className="reader-page" key={page.number}>
                          <span className="reader-page-label">
                            SLIDE {page.number}
                          </span>
                          <p>{page.text}</p>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="reader-pptx-canvas">
                      <PptxPresentationViewer
                        key={readerOriginalUrl}
                        src={readerOriginalUrl}
                        width="100%"
                        height="100%"
                        slide={readerPptxSlide}
                        fit="contain"
                        selectableText
                        loading={
                          <div className="reader-pptx-loading">
                            Preparing slide preview…
                          </div>
                        }
                        renderError={(previewError) => (
                          <p className="reader-pptx-error" role="alert">
                            {previewError.message}
                          </p>
                        )}
                        onLoad={(info) => {
                          setReaderPptxSlideCount(info.slideCount);
                          setReaderPptxSlide(0);
                        }}
                        onError={(previewError) =>
                          setReaderPptxError(previewError.message)
                        }
                        onSlideChange={setReaderPptxSlide}
                      />
                    </div>
                  )}
                </div>
              ) : readerOriginalType.includes("wordprocessingml.document") && readerOriginalUrl ? (
                <div className="reader-docx-preview" ref={docxPreviewRef} />
              ) : (
                readerMaterial.pages.map((page) => (
                  <article className="reader-page" key={page.number}>
                    {readerMaterial.pages.length > 1 && (
                      <span className="reader-page-label">PAGE {page.number}</span>
                    )}
                    <p>{page.text}</p>
                  </article>
                ))
              )}
            </div>
            <footer className="reader-footer">
              <span>
                Resize from any edge. PDF toolbar: thumbnails and zoom.
              </span>
              <button
                className="button button-green"
                type="button"
                onClick={() => void closeReader()}
              >
                <Check size={16} />
                Finish reading
              </button>
            </footer>
            {!readerIsFullscreen &&
              (
                [
                  ["n", "top edge"],
                  ["e", "right edge"],
                  ["s", "bottom edge"],
                  ["w", "left edge"],
                  ["ne", "top-right corner"],
                  ["nw", "top-left corner"],
                  ["se", "bottom-right corner"],
                  ["sw", "bottom-left corner"],
                ] as const
              ).map(([direction, label]) => (
                <div
                  key={direction}
                  className={`reader-resize-handle reader-resize-${direction}`}
                  role="separator"
                  aria-label={`Resize reader from ${label}`}
                  tabIndex={0}
                  onPointerDown={(event) => {
                    if (readerIsFullscreen) return;
                    const modal = event.currentTarget.parentElement;
                    if (!modal) return;
                    const rect = modal.getBoundingClientRect();
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setReaderResizeDrag({
                      direction,
                      pointerId: event.pointerId,
                      startX: event.clientX,
                      startY: event.clientY,
                      frame: {
                        left: rect.left,
                        top: rect.top,
                        width: rect.width,
                        height: rect.height,
                      },
                    });
                  }}
                  onPointerMove={moveReaderResize}
                  onPointerUp={endReaderResize}
                  onPointerCancel={endReaderResize}
                  onKeyDown={(event) =>
                    resizeReaderWithKeyboard(
                      event,
                      direction,
                      event.currentTarget.parentElement,
                    )
                  }
                />
              ))}
          </section>
        </div>
      )}
      {courseModal && (
        <Modal title="Create a course" close={() => setCourseModal(false)}>
          <form className="stack-form" onSubmit={addCourse}>
            <label>
              Course code
              <input
                required
                value={courseCode}
                onChange={(event) => setCourseCode(event.target.value)}
                placeholder="BIO 204"
              />
            </label>
            <label>
              Course name
              <input
                required
                value={courseTitle}
                onChange={(event) => setCourseTitle(event.target.value)}
                placeholder="Cellular biology"
              />
            </label>
            <button className="button button-dark modal-submit" disabled={busy}>
              Create course <ArrowUpRight size={16} />
            </button>
          </form>
        </Modal>
      )}
      {noteUploadOpen && (
        <Modal
          title="Add course note"
          close={() => {
            if (!busy) {
              setNoteUploadOpen(false);
              setNoteUploadFile(null);
            }
          }}
        >
          <form
            className="stack-form notes-upload-form"
            onSubmit={(event) => void uploadNoteFromNotes(event)}
          >
            <label>
              Course
              <select
                required
                value={noteUploadCourseId}
                onChange={(event) =>
                  setNoteUploadCourseId(Number(event.target.value) || "")
                }
              >
                {courses.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.code} — {item.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Note file
              <input
                required
                type="file"
                accept={DOCUMENT_FILE_ACCEPT}
                disabled={busy}
                onChange={(event) =>
                  setNoteUploadFile(event.currentTarget.files?.[0] ?? null)
                }
              />
            </label>
            <button
              className="button button-green modal-submit"
              type="submit"
              disabled={busy || !noteUploadCourseId || !noteUploadFile}
            >
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Upload size={16} />
              )}
              Upload note
            </button>
          </form>
        </Modal>
      )}
      {taskModal && (
        <Modal title="Add a deadline" close={() => setTaskModal(false)}>
          <form className="stack-form" onSubmit={addTask}>
            <label>
              What needs doing?
              <input
                required
                value={taskTitle}
                onChange={(event) => setTaskTitle(event.target.value)}
                placeholder="Submit lab report"
              />
            </label>
            <label>
              Due date
              <input
                required
                type="datetime-local"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </label>
            <label>
              Course
              <select
                value={courseId}
                onChange={(event) =>
                  setCourseId(Number(event.target.value) || "")
                }
              >
                <option value="">Personal / other</option>
                {courses.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} - {item.title}
                  </option>
                ))}
              </select>
            </label>
            <button className="button button-dark modal-submit" disabled={busy}>
              Add to planner <ArrowUpRight size={16} />
            </button>
          </form>
        </Modal>
      )}
      {classRoutineManagerOpen && (
        <Modal
          title="Weekly class routine"
          close={() => setClassRoutineManagerOpen(false)}
        >
          <div className="class-routine-manager">
            <p className="muted">
              These classes repeat every week. Add a course first if you haven’t created one yet.
            </p>
            {classRoutineLoading ? (
              <p className="class-routine-manager-state" role="status">
                Loading your routine…
              </p>
            ) : classRoutineError ? (
              <p className="class-routine-manager-state class-routine-manager-error" role="alert">
                {classRoutineError}
              </p>
            ) : classRoutines.length ? (
              <div className="class-routine-manager-list">
                {classRoutines.map((routine) => (
                  <article className="class-routine-manager-entry" key={routine.id}>
                    <div>
                      <strong>{routine.courseCode} · {routine.courseTitle}</strong>
                      <span>
                        {weekdays[routine.weekday]} · {routine.startTime}–{routine.endTime}
                        {routine.location ? ` · ${routine.location}` : ""}
                      </span>
                    </div>
                    <div className="class-routine-manager-actions">
                      <button
                        type="button"
                        aria-label={`Edit ${routine.courseCode} class`}
                        onClick={() => openClassRoutineForm(routine)}
                      >
                        <Pencil size={14} />
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${routine.courseCode} class`}
                        disabled={deletingClassRoutineId === routine.id}
                        onClick={() => void removeClassRoutine(routine)}
                      >
                        {deletingClassRoutineId === routine.id ? (
                          <LoaderCircle className="spin" size={14} />
                        ) : (
                          <Trash2 size={14} />
                        )}
                        Remove
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="class-routine-manager-state">
                No classes yet. Add your first class to build your weekly routine.
              </p>
            )}
            <button
              className="button button-dark modal-submit"
              type="button"
              disabled={!courses.length || classRoutineLoading}
              onClick={() => openClassRoutineForm()}
            >
              <Plus size={16} />
              Add class schedule
            </button>
          </div>
        </Modal>
      )}
      {classRoutineEditorOpen && (
        <Modal
          title={classRoutineEditing ? "Edit class" : "Add class schedule"}
          close={() => {
            if (!classRoutineSaving) {
              setClassRoutineEditorOpen(false);
              setClassRoutineEditing(null);
              setClassRoutineSelectedDays([]);
              setClassRoutineDayDetails({});
              setClassRoutineManagerOpen(true);
            }
          }}
        >
          <form className="stack-form" onSubmit={saveClassRoutine}>
            <label>
              Course
              <select
                required
                value={classRoutineCourseId}
                onChange={(event) =>
                  setClassRoutineCourseId(Number(event.target.value) || "")
                }
              >
                <option value="">Choose a course</option>
                {courses.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} — {item.title}
                  </option>
                ))}
              </select>
            </label>
            {classRoutineEditing ? (
              <>
                <label>
                  Day of the week
                  <select
                    required
                    value={classRoutineWeekday}
                    onChange={(event) =>
                      setClassRoutineWeekday(Number(event.target.value))
                    }
                  >
                    {weekdays.map((day, index) => (
                      <option key={day} value={index}>{day}</option>
                    ))}
                  </select>
                </label>
                <div className="class-routine-time-fields">
                  <label>
                    Starts
                    <input
                      required
                      type="time"
                      value={classRoutineStartTime}
                      onChange={(event) => setClassRoutineStartTime(event.target.value)}
                    />
                  </label>
                  <label>
                    Ends
                    <input
                      required
                      type="time"
                      value={classRoutineEndTime}
                      onChange={(event) => setClassRoutineEndTime(event.target.value)}
                    />
                  </label>
                </div>
                <label>
                  Room or location <span className="muted">(optional)</span>
                  <input
                    maxLength={120}
                    value={classRoutineLocation}
                    onChange={(event) => setClassRoutineLocation(event.target.value)}
                    placeholder="Room 204"
                  />
                </label>
              </>
            ) : (
              <>
                <fieldset className="class-routine-day-selector">
                  <legend>Class days</legend>
                  <div className="class-routine-day-options">
                    {weekdays.map((day, index) => {
                      const selected = classRoutineSelectedDays.includes(index);
                      return (
                        <label
                          className={`class-routine-day-option ${selected ? "selected" : ""}`}
                          key={day}
                        >
                          <input
                            type="checkbox"
                            aria-label={day}
                            checked={selected}
                            onChange={(event) =>
                              toggleClassRoutineDay(index, event.target.checked)
                            }
                          />
                          <span>{day.slice(0, 3)}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p>Select every day this course meets. Set the time and room separately for each day.</p>
                </fieldset>
                {classRoutineSelectedDays.length ? (
                  <div className="class-routine-day-fields">
                    {classRoutineSelectedDays.map((weekday) => {
                      const details = classRoutineDayDetails[weekday] ?? {
                        startTime: "",
                        endTime: "",
                        location: "",
                      };
                      return (
                        <section className="class-routine-day-field" key={weekday}>
                          <h3>{weekdays[weekday]}</h3>
                          <div className="class-routine-time-fields">
                            <label>
                              Starts
                              <input
                                required
                                type="time"
                                value={details.startTime}
                                onChange={(event) =>
                                  updateClassRoutineDay(weekday, "startTime", event.target.value)
                                }
                              />
                            </label>
                            <label>
                              Ends
                              <input
                                required
                                type="time"
                                value={details.endTime}
                                onChange={(event) =>
                                  updateClassRoutineDay(weekday, "endTime", event.target.value)
                                }
                              />
                            </label>
                          </div>
                          <label>
                            Room or location <span className="muted">(optional)</span>
                            <input
                              maxLength={120}
                              value={details.location}
                              onChange={(event) =>
                                updateClassRoutineDay(weekday, "location", event.target.value)
                              }
                              placeholder="Room 204"
                            />
                          </label>
                        </section>
                      );
                    })}
                  </div>
                ) : (
                  <p className="class-routine-select-prompt">Select one or more days to set their class details.</p>
                )}
              </>
            )}
            {classRoutineError && (
              <p className="class-routine-manager-state class-routine-manager-error" role="alert">
                {classRoutineError}
              </p>
            )}
            <button
              className="button button-dark modal-submit"
              type="submit"
              disabled={
                classRoutineSaving ||
                !classRoutineCourseId ||
                (!classRoutineEditing && !classRoutineSelectedDays.length)
              }
            >
              {classRoutineSaving ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Check size={16} />
              )}
              {classRoutineEditing ? "Save changes" : "Add to routine"}
            </button>
          </form>
        </Modal>
      )}
      {planModal && (
        <Modal title="Plan for an exam" close={() => setPlanModal(false)}>
          <form className="stack-form" onSubmit={createStudyPlan}>
            <label>
              Course
              <select required value={courseId} onChange={(event) => setCourseId(Number(event.target.value) || "")}>
                <option value="">Choose a course</option>
                {courses.map((item) => <option key={item.id} value={item.id}>{item.code} - {item.title}</option>)}
              </select>
            </label>
            <label>
              Exam date
              <input required type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} />
            </label>
            <label>
              Available study hours per day
              <input required type="number" min="0.5" max="8" step="0.5" value={hoursPerDay} onChange={(event) => setHoursPerDay(event.target.value)} />
            </label>
            <button className="button button-dark modal-submit" disabled={busy || !courseId}>
              {busy && <LoaderCircle className="spin" size={16} />}
              Create study plan <ArrowUpRight size={16} />
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  note,
  className,
  icon,
  onClick,
}: {
  label: string;
  value: string | number;
  note: string;
  className: string;
  icon: ReactNode;
  onClick?: () => void;
}) {
  const content = (
    <>
      <div className="stat-content">
        <div className="stat-top">
          <span className="stat-dot" aria-hidden="true" />
          {label}
        </div>
        <div className="stat-value-row">
          <strong>{value}</strong>
          <small>{note}</small>
        </div>
      </div>
      <span className="stat-icon" aria-hidden="true">
        {icon}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        className={`stat-card stat-card-action ${className}`}
        type="button"
        onClick={onClick}
      >
        {content}
      </button>
    );
  }

  return (
    <article className={`stat-card ${className}`}>
      {content}
    </article>
  );
}
function CourseSelect({
  courses,
  value,
  onChange,
  label = "COURSE",
}: {
  courses: Course[];
  value: number | "";
  onChange: (value: number | "") => void;
  label?: string;
}) {
  return (
    <label className="course-select">
      <span>{label}</span>
      <select
        aria-label="Choose course"
        value={value}
        onChange={(event) => onChange(Number(event.target.value) || "")}
      >
        <option value="">Choose a course</option>
        {courses.map((course) => (
          <option key={course.id} value={course.id}>
            {course.code} - {course.title}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </label>
  );
}
function PageTitle({
  eyebrow,
  title,
  body,
  children,
  className,
}: {
  eyebrow: string;
  title: string;
  body: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`page-title-row ${className ?? ""}`}>
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="muted">{body}</p>
      </div>
      {children}
    </div>
  );
}
function EmptyState({
  title,
  body,
  action,
  onClick,
}: {
  title: string;
  body: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <CalendarDays size={19} />
      </span>
      <h3>{title}</h3>
      <p>{body}</p>
      <button className="text-button" onClick={onClick}>
        {action} <ArrowUpRight size={14} />
      </button>
    </div>
  );
}
function CourseArtwork({
  courseId,
  seed,
  variant,
}: {
  courseId: number;
  seed: string;
  variant: number;
}) {
  const seedHash = [...seed].reduce(
    (hash, character) =>
      Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0,
    2166136261,
  );
  const randomAt = (index: number) => {
    const mixed = Math.imul(
      (seedHash + Math.imul(index + 1, 0x9e3779b9)) >>> 0,
      0x85ebca6b,
    );
    const shuffled = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
    return ((shuffled ^ (shuffled >>> 16)) >>> 0) / 4294967296;
  };
  const nodes = Array.from({ length: 14 }, (_, index) => ({
    x: 150 + randomAt(index * 3) * 480,
    y: 8 + randomAt(index * 3 + 1) * 164,
    radius: 1.5 + randomAt(index * 3 + 2) * 2.5,
  }));
  const links = nodes.flatMap((node, index) =>
    [index + 1, index + 3]
      .filter((target) => target < nodes.length)
      .map((target) => ({ from: node, to: nodes[target] })),
  );
  const palettes = [
    { start: "#061827", end: "#0d5860", glow: "#83e3e7" },
    { start: "#0a1028", end: "#1d4382", glow: "#69c7ff" },
    { start: "#171327", end: "#673c55", glow: "#ffc27b" },
    { start: "#071c20", end: "#176658", glow: "#73e0c3" },
  ];
  const palette = palettes[variant % palettes.length];
  const gradientId = `course-art-${courseId}`;

  return (
    <svg
      className="course-card-artwork"
      viewBox="0 0 640 180"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.start} />
          <stop offset="100%" stopColor={palette.end} />
        </linearGradient>
        <radialGradient id={`${gradientId}-glow`}>
          <stop offset="0%" stopColor={palette.glow} stopOpacity=".9" />
          <stop offset="100%" stopColor={palette.glow} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="640" height="180" fill={`url(#${gradientId})`} />
      <circle
        cx={180 + randomAt(1000) * 400}
        cy={randomAt(1001) * 180}
        r="105"
        fill={`url(#${gradientId}-glow)`}
      />
      <g fill="none" stroke={palette.glow} strokeOpacity=".4">
        {links.map(({ from, to }, index) => (
          <line
            key={index}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            strokeWidth={index % 3 === 0 ? 1.2 : 0.7}
          />
        ))}
      </g>
      <g fill={palette.glow}>
        {nodes.map((node, index) => (
          <circle
            key={index}
            cx={node.x}
            cy={node.y}
            r={node.radius}
            fillOpacity={index % 4 === 0 ? ".95" : ".75"}
          />
        ))}
      </g>
      {variant === 1 && (
        <g
          fill="none"
          stroke={palette.glow}
          strokeOpacity=".42"
          strokeWidth="1.2"
        >
          <circle cx="488" cy="90" r="52" strokeDasharray="3 7" />
          <circle cx="488" cy="90" r="28" />
          <path d="M436 90h104M488 38v104M451 53l74 74M525 53l-74 74" />
        </g>
      )}
      {variant === 2 && (
        <g
          fill="#ffffff14"
          stroke={palette.glow}
          strokeOpacity=".55"
          strokeWidth="1.4"
        >
          <path d="M370 42h74v26h-74zM480 42h74v26h-74zM425 112h74v26h-74z" />
          <path d="M444 55h36M517 68v24l-55 20M407 68v24l55 20" fill="none" />
        </g>
      )}
      {variant === 3 && (
        <g stroke={palette.glow} strokeOpacity=".43" strokeWidth="2">
          {Array.from({ length: 7 }, (_, index) => (
            <line
              key={index}
              x1="330"
              y1={28 + index * 19}
              x2={440 + ((index * 47) % 160)}
              y2={28 + index * 19}
            />
          ))}
        </g>
      )}
    </svg>
  );
}
function CourseGrid({
  courses,
  onChoose,
  onAdd,
  onDelete,
  deletingCourseId,
}: {
  courses: Course[];
  onChoose: (id: number) => void;
  onAdd: () => void;
  onDelete: (course: Course) => void;
  deletingCourseId: number | null;
}) {
  if (!courses.length)
    return (
      <div className="course-empty">
        <div className="empty-icon">
          <BookOpen size={21} />
        </div>
        <h3>A fresh semester starts here.</h3>
        <p className="muted">
          Create a course, then add the materials you want to study.
        </p>
        <button className="button button-outline" onClick={onAdd}>
          <Plus size={15} />
          Create your first course
        </button>
      </div>
    );
  return (
    <div className="course-grid">
      {courses.map((course, index) => (
        <div className="course-card-item" key={course.id}>
          <button
            className="course-card"
            type="button"
            onClick={() => onChoose(course.id)}
          >
            <div className={`course-card-banner banner-${index % 4}`}>
              <CourseArtwork
                courseId={course.id}
                seed={`${course.code} ${course.title}`}
                variant={index % 4}
              />
              <span className="course-card-banner-identity">
                <span className="course-code">{course.code}</span>
                <BookOpen size={22} strokeWidth={1.5} />
              </span>
            </div>
            <div className="course-card-body">
              <h3>{course.title}</h3>
              <div className="course-card-meta">
                <span>
                  <FileText size={14} />
                  {course.documents.length} notes
                </span>
                <span>{course.deckCount} sets</span>
              </div>
              <span className="course-card-arrow">
                <ArrowUpRight size={16} />
              </span>
            </div>
          </button>
          <button
            className="course-card-delete"
            type="button"
            aria-label={`Delete ${course.code} - ${course.title}`}
            title={`Delete ${course.code}`}
            disabled={deletingCourseId !== null}
            onClick={() => onDelete(course)}
          >
            {deletingCourseId === course.id ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Trash2 size={16} />
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button onClick={close} aria-label="Close dialog">
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
function StudyResult({
  asset,
  mode,
  onSubmitQuiz,
}: {
  asset: Asset;
  mode: "flashcards" | "quiz" | "summary";
  onSubmitQuiz: (answers: number[]) => Promise<QuizResult>;
}) {
  const [selections, setSelections] = useState<Record<number, number>>(() =>
    Object.fromEntries(
      (asset.result?.answers ?? []).map((answer, index) => [index, answer]),
    ),
  );
  const [quizResult, setQuizResult] = useState<QuizResult | null>(
    asset.result ?? null,
  );
  const [quizSubmitting, setQuizSubmitting] = useState(false);
  const [quizError, setQuizError] = useState("");
  async function submitQuiz() {
    const questions = asset.questions ?? [];
    setQuizSubmitting(true);
    setQuizError("");
    try {
      setQuizResult(
        await onSubmitQuiz(questions.map((_, index) => selections[index] ?? -1)),
      );
    } catch (reason) {
      setQuizError(reason instanceof Error ? reason.message : "Could not save your quiz result.");
    } finally {
      setQuizSubmitting(false);
    }
  }
  if (mode === "summary")
    return (
      <div className="study-result">
        <p className="eyebrow">KEY TAKEAWAYS</p>
        <h3>{asset.title ?? "From your course notes"}</h3>
        <div className="summary-bullets">
          {(asset.cards ?? []).map((card, index) => (
            <div className="summary-item" key={index}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <div className="summary-card-copy">
                {card.heading && <h4>{card.heading}</h4>}
                <p>{card.answer}</p>
                {card.keyPoints?.length ? (
                  <ul>
                    {card.keyPoints.map((point, pointIndex) => (
                      <li key={pointIndex}>{point}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  if (mode === "quiz")
    return (
      <div className="study-result">
        <p className="eyebrow">PRACTICE QUIZ</p>
        <h3>{asset.title ?? "Course review"}</h3>
        {!quizResult && asset.score != null && (
          <div className="quiz-score">
            Previous score <strong>{Math.round(asset.score)}%</strong>
          </div>
        )}
        {quizResult && (
          <div className="quiz-score">
            {quizResult.correct} / {quizResult.total} correct{" "}
            <strong>{Math.round(quizResult.score)}%</strong>
          </div>
        )}
        {quizError && <p className="form-error" role="alert">{quizError}</p>}
        {(asset.questions ?? []).map((item, index) => (
          <article className="quiz-question" key={index}>
            <strong>
              {index + 1}. {item.question}
            </strong>
            <div className="quiz-options">
              {item.options.map((option, optionIndex) => (
                <button
                  type="button"
                  key={optionIndex}
                  className={
                    selections[index] === optionIndex
                      ? "quiz-option selected"
                      : "quiz-option"
                  }
                  aria-pressed={selections[index] === optionIndex}
                  disabled={Boolean(quizResult)}
                  onClick={() =>
                    setSelections((current) => ({
                      ...current,
                      [index]: optionIndex,
                    }))
                  }
                >
                  <span>{String.fromCharCode(65 + optionIndex)}</span>
                  {option}
                </button>
              ))}
            </div>
            {quizResult && (
              <small
                className={
                  quizResult.results[index]?.isCorrect
                    ? "quiz-feedback correct"
                    : "quiz-feedback incorrect"
                }
              >
                {quizResult.results[index]?.isCorrect
                  ? "Correct. "
                  : `Not quite. Correct answer: ${item.options[quizResult.results[index]?.correctIndex]}. `}
                {quizResult.results[index]?.explanation}
              </small>
            )}
          </article>
        ))}
        {!quizResult && (
          <>
            <button
              className="button button-dark quiz-submit"
              onClick={() => void submitQuiz()}
              disabled={quizSubmitting}
            >
              {quizSubmitting ? <LoaderCircle className="spin" size={15} /> : "Check answers"}
              {!quizSubmitting && <ArrowUpRight size={15} />}
            </button>
          </>
        )}
      </div>
    );
  return (
    <div className="study-result">
      <p className="eyebrow">
        {asset.cards?.length ?? 0} {asset.kind === "summary" ? "KEY TAKEAWAYS" : "FLASHCARDS"}
      </p>
      <h3>{asset.topic ?? "Key ideas"}</h3>
      <div className="flashcard-list">
        {(asset.cards ?? []).slice(0, 8).map((card, index) => (
          <details className="flashcard" key={index}>
            <summary>
              <span>{String(index + 1).padStart(2, "0")}</span>
              {asset.kind === "summary" ? card.heading ?? card.question : card.question}
              <ChevronDown size={16} />
            </summary>
            <div className="flashcard-answer">
              <p>{card.answer}</p>
              {card.keyPoints?.length ? (
                <ul>
                  {card.keyPoints.map((point, pointIndex) => (
                    <li key={pointIndex}>{point}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
