// ...existing code...
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Course, Lesson, Module, ProctorStatus, User, CourseInternalAssessment, PracticeProblem } from '../types';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { sanitizeForFirestore } from '../services/firebase';
import {
  fetchAllStudentsFromFirestore,
  fetchAllSubmissionsFromFirestore,
  fetchStudentSubmissionsForAdmin,
  requestCreativeChallengeRedo,
  changeAdminPassword,
  saveCoursesToFirestore,
  resetStudentCourseProgressInFirestore,
  StudentOverview,
  updateStudentProctoringReview,
  setStudentModuleDeadlineOverride,
  DEFAULT_ADMIN_CREDENTIALS,
  seedStudentsToFirestore,
  deleteStudentFromFirestore,
  exportFirestoreToJSON,
  sanitizeStudentAssignments,
  recoverCompletionsFromAcceptedSubmissions,
  addIssueReportComment,
  fetchIssueReports,
  getIssueReportScreenshotUrl,
  updateIssueReportStatus,
  IssueReport,
  IssueReportStatus,
} from '../services/firebase';
import { parseSeedFile, SeedStudentRow } from '../services/seedParser';
import { MOCK_COURSES } from '../constants';
import { exportInstructorProgressToExcel, exportStudentsToExcel, exportStudentsToCsv, exportPythonRubricsToExcel } from '../services/excelExportService';
import { AdminProblemEditorModal } from './AdminProblemEditorModal';
import { AdminInstructorManager } from './AdminInstructorManager';
import { AssignCourseModal } from './AssignCourseModal';
import Judge0SettingsModal from './Judge0SettingsModal';
import { fetchInstructorsList } from '../services/firebase';
import { InstructorAccount } from '../types';
import { getModuleCurriculumCounts } from '../services/progressService';
import { parseMCQImportText } from '../services/mcqImportService';

interface AdminDashboardProps {
  courses: Course[];
  onUpdateCourses: (courses: Course[], options?: { skipFirestoreSave?: boolean }) => void;
  onRefreshCourses?: () => void;
  onLogout?: () => void;
  currentUser?: User | null;
}

const AdminDashboard: React.FC<AdminDashboardProps> = ({
  courses,
  onUpdateCourses,
  onRefreshCourses,
  onLogout,
  currentUser
}) => {
  const isInstructor = currentUser?.role === 'instructor';
  const canManageCourseTests = currentUser?.role === 'instructor' || currentUser?.role === 'admin';
  const canViewInternalMarks = currentUser?.role === 'admin';
  const [activeTab, setActiveTab] = useState<'courses' | 'instructors' | 'students' | 'instructor-progress' | 'submissions' | 'coding-tests' | 'practice-problems' | 'issues'>('courses');
  const [practiceCourseId, setPracticeCourseId] = useState('');
  const [practiceTopic, setPracticeTopic] = useState('');
  const [practiceTitle, setPracticeTitle] = useState('');
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [isEditingNew, setIsEditingNew] = useState<boolean>(false);
  const [isSavingCourse, setIsSavingCourse] = useState(false);
  const [courseSaveError, setCourseSaveError] = useState<string | null>(null);
  const [mcqImportText, setMcqImportText] = useState('');
  const [mcqImportMessage, setMcqImportMessage] = useState<{
    lessonId: string;
    type: 'error' | 'success';
    text: string;
  } | null>(null);
  const [assignModalCourse, setAssignModalCourse] = useState<Course | null>(null);
  const [courseImportPreview, setCourseImportPreview] = useState<Course | null>(null);
  const [courseImportError, setCourseImportError] = useState<string | null>(null);
  const [isPublishingCourseImport, setIsPublishingCourseImport] = useState<boolean>(false);
  const [selectedCourseFilter, setSelectedCourseFilter] = useState<string>('ALL');
  const [selectedInstructorFilter, setSelectedInstructorFilter] = useState<string>('ALL');
  const [progressFilter, setProgressFilter] = useState<'ALL' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'>('ALL');
  const [studentSort, setStudentSort] = useState<'NAME' | 'PROGRESS_DESC' | 'LAST_ACTIVE' | 'ALERTS_DESC'>('NAME');
  const [bulkSelectMode, setBulkSelectMode] = useState<'none' | 'all-matched'>('none');
  const [bulkSelectedUids, setBulkSelectedUids] = useState<Set<string>>(new Set());
  const [showJudge0Settings, setShowJudge0Settings] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordChangeError, setPasswordChangeError] = useState<string | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isRecoveringProgress, setIsRecoveringProgress] = useState(false);

  // Instructor Course Scoping:
  const currentInstructorEmail = currentUser?.email?.toLowerCase().trim();
  const assignedCourseIds = useMemo(() => {
    if (!isInstructor) return courses.map(c => c.id);
    const fromUser = currentUser?.assignedCourseIds || [];
    const fromCourses = courses
      .filter(c =>
        (currentInstructorEmail && c.assignedInstructors?.some(i => i.email.toLowerCase().trim() === currentInstructorEmail)) ||
        (currentUser?.uid && c.assignedInstructors?.some(i => i.uid === currentUser.uid))
      )
      .map(c => c.id);
    const merged = Array.from(new Set([...fromUser, ...fromCourses]));
    // Fallback for default instructor if no course explicitly tagged yet
    if (merged.length === 0 && (currentInstructorEmail?.includes('instructor') || currentUser?.username?.toLowerCase().includes('balaji') || currentUser?.username?.toLowerCase().includes('instructor'))) {
      return ['dsa-comprehensive'];
    }
    return merged;
  }, [isInstructor, currentUser, courses, currentInstructorEmail]);
  const canViewPythonRubric = canViewInternalMarks || (isInstructor && assignedCourseIds.includes('python-programming'));

  const visibleCourses = useMemo(() => {
    if (!isInstructor) return courses;
    return courses.filter(c => assignedCourseIds.includes(c.id));
  }, [isInstructor, courses, assignedCourseIds]);

  // Problem & Test Case Editor Modal State
  const [problemModalState, setProblemModalState] = useState<{
    isOpen: boolean;
    lesson: Lesson | null;
    moduleIndex: number;
    lessonIndex: number;
    courseTitle: string;
    moduleTitle: string;
  }>({
    isOpen: false,
    lesson: null,
    moduleIndex: -1,
    lessonIndex: -1,
    courseTitle: '',
    moduleTitle: ''
  });

  // Firestore students & submissions state
  const [students, setStudents] = useState<StudentOverview[]>([]);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [isLoadingStudents, setIsLoadingStudents] = useState<boolean>(false);
  const [isLoadingStudentSubmissions, setIsLoadingStudentSubmissions] = useState(false);
  const [studentSubmissionsLoadError, setStudentSubmissionsLoadError] = useState<string | null>(null);
  const hasLoadedStudents = useRef(false);
  const isLoadingStudentsRef = useRef(false);
  const studentSubmissionsRequestId = useRef(0);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState<boolean>(false);
  const [exportSuccessMessage, setExportSuccessMessage] = useState<string | null>(null);
  const [issueReports, setIssueReports] = useState<IssueReport[]>([]);
  const [isLoadingIssueReports, setIsLoadingIssueReports] = useState(false);
  const [issueReportsError, setIssueReportsError] = useState<string | null>(null);
  const [updatingIssueReportId, setUpdatingIssueReportId] = useState<string | null>(null);
  const [issueScreenshotUrls, setIssueScreenshotUrls] = useState<Record<string, string>>({});
  const [loadingIssueScreenshotId, setLoadingIssueScreenshotId] = useState<string | null>(null);
  const [issueCommentDrafts, setIssueCommentDrafts] = useState<Record<string, string>>({});
  const [savingIssueCommentId, setSavingIssueCommentId] = useState<string | null>(null);

  // Instructors state
  const [instructors, setInstructors] = useState<InstructorAccount[]>([]);

  // Student progress details & Code Inspector Modal
  const [selectedStudentForDetails, setSelectedStudentForDetails] = useState<StudentOverview | null>(null);
  const [assessmentBreakdown, setAssessmentBreakdown] = useState<{ student: StudentOverview; courseId: string } | null>(null);
  const [inspectedSubmission, setInspectedSubmission] = useState<any | null>(null);
  const [expandedCourseId, setExpandedCourseId] = useState<string | null>(null);

  // Search & Filters
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [studentDeptFilter, setStudentDeptFilter] = useState<string>('ALL');
  const [studentSectionFilter, setStudentSectionFilter] = useState<string>('ALL');
  const [studentYearFilter, setStudentYearFilter] = useState<string>('ALL');
  const [selectedModuleFilter, setSelectedModuleFilter] = useState<string>('ALL');
  const [submissionFilter, setSubmissionFilter] = useState<string>('ALL');
  const [proctorFilter, setProctorFilter] = useState<'ALL' | 'FLAGGED' | 'WARNING' | 'EXCUSED' | 'SWITCHES' | 'CLEAN'>('ALL');

  // Proctoring Modal Edit State
  const [proctorStatusEdit, setProctorStatusEdit] = useState<ProctorStatus>('CLEAN');
  const [proctorNotesEdit, setProctorNotesEdit] = useState<string>('');
  const [tabSwitchCountEdit, setTabSwitchCountEdit] = useState<number>(0);
  const [isSavingProctorReview, setIsSavingProctorReview] = useState<boolean>(false);
  const [proctorSaveSuccess, setProctorSaveSuccess] = useState<string | null>(null);

  // Student Course Progress Reset State
  const [resetConfirmState, setResetConfirmState] = useState<{
    isOpen: boolean;
    student: StudentOverview | null;
    courseId: string;
    courseTitle: string;
    moduleId: string;
    moduleTitle: string;
    completedCount: number;
  }>({
    isOpen: false,
    student: null,
    courseId: '',
    courseTitle: '',
    moduleId: '',
    moduleTitle: '',
    completedCount: 0
  });
  const [isResettingCourse, setIsResettingCourse] = useState<boolean>(false);
  const [requestingRedoLessonId, setRequestingRedoLessonId] = useState<string | null>(null);
  const [courseResetNotification, setCourseResetNotification] = useState<string | null>(null);

  // Student Seed Upload State
  const [seedPreviewRows, setSeedPreviewRows] = useState<SeedStudentRow[]>([]);
  const [seedErrors, setSeedErrors] = useState<string[]>([]);
  const [isSeedingActive, setIsSeedingActive] = useState<boolean>(false);
  const [seedResult, setSeedResult] = useState<{ success: number; failed: number; errors: string[] } | null>(null);
  const [showSeedPanel, setShowSeedPanel] = useState<boolean>(false);

  const initiateResetCourseProgress = (
    student: StudentOverview,
    courseId: string,
    courseTitle: string,
    moduleId: string,
    moduleTitle: string,
    completedCount: number = 0
  ) => {
    setResetConfirmState({
      isOpen: true,
      student,
      courseId,
      courseTitle,
      moduleId,
      moduleTitle,
      completedCount
    });
  };

  const handleRequestCreativeRedo = async (
    student: StudentOverview,
    courseId: string,
    submission: NonNullable<StudentOverview['creativeSubmissions']>[number]
  ) => {
    if (!window.confirm(`Request "${submission.lessonTitle}" to be redone by ${student.displayName}?`)) return;
    setRequestingRedoLessonId(submission.lessonId);
    try {
      const redoLessonIds = await requestCreativeChallengeRedo(
        student.uid,
        student.displayName,
        student.username,
        student.email,
        student.regNo,
        courseId,
        submission.lessonId
      );
      const targetCourse = courses.find(course => course.id === courseId) || MOCK_COURSES.find(course => course.id === courseId);
      const updateStudent = (record: StudentOverview): StudentOverview => {
        const completedLessonIds = (record.completedLessonIds || []).filter(id => id !== submission.lessonId);
        const enrolledCourses = (record.enrolledCourses || []).map(courseProgress => {
          if (courseProgress.courseId !== courseId || !targetCourse) return courseProgress;
          const courseLessons = targetCourse.modules.flatMap(module => module.lessons);
          const completedCount = courseLessons.filter(lesson => completedLessonIds.includes(lesson.id)).length;
          return {
            ...courseProgress,
            completedLessons: completedCount,
            progressPercentage: courseLessons.length ? Math.round(completedCount / courseLessons.length * 100) : 0,
            isCompleted: courseLessons.length > 0 && completedCount === courseLessons.length
          };
        });
        return {
          ...record,
          completedLessonIds,
          completedLessonsCount: completedLessonIds.length,
          redoCreativeChallengeLessonIds: redoLessonIds,
          enrolledCourses
        };
      };

      setStudents(previous => previous.map(record => record.uid === student.uid ? updateStudent(record) : record));
      setSelectedStudentForDetails(previous => previous?.uid === student.uid ? updateStudent(previous) : previous);
      setCourseResetNotification(`Redo requested for "${submission.lessonTitle}". The student will see it in their course dashboard.`);
      window.setTimeout(() => setCourseResetNotification(null), 4500);
    } catch (error) {
      console.error('Failed to request creative challenge redo:', error);
      alert(`Unable to request a redo for "${submission.lessonTitle}". Please try again.`);
    } finally {
      setRequestingRedoLessonId(null);
    }
  };

  const closeChangePasswordModal = () => {
    setShowChangePassword(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordChangeError(null);
  };

  const handleAdminPasswordChange = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordChangeError(null);
    if (newPassword !== confirmNewPassword) {
      setPasswordChangeError('The new passwords do not match.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordChangeError('Choose a password with at least 8 characters.');
      return;
    }

    setIsChangingPassword(true);
    try {
      await changeAdminPassword(currentPassword, newPassword);
      closeChangePasswordModal();
      window.alert('Admin password changed successfully.');
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPasswordChangeError('Current password is incorrect.');
      } else if (code === 'auth/requires-recent-login') {
        setPasswordChangeError('Please log out, sign in again, and then change the password.');
      } else {
        setPasswordChangeError(error instanceof Error ? error.message : 'Unable to change the password. Please try again.');
      }
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleConfirmResetCourseProgress = async () => {
    if (!resetConfirmState.student || !resetConfirmState.courseId) return;

    const { student, courseId, courseTitle, moduleId, moduleTitle } = resetConfirmState;
    setIsResettingCourse(true);

    try {
      const targetCourse = courses.find(c => c.id === courseId) || MOCK_COURSES.find(c => c.id === courseId);
      if (!targetCourse) {
        throw new Error('Course not found');
      }

      const targetModule = targetCourse.modules?.find(module => module.id === moduleId);
      if (!targetModule) {
        throw new Error('Unit not found');
      }
      const moduleLessonIds = targetModule.lessons?.map(lesson => lesson.id) || [];

      // Execute Firebase & LocalStorage reset
      await resetStudentCourseProgressInFirestore(
        student.uid,
        student.displayName,
        courseId,
        targetCourse,
        student.email,
        student.regNo
        ,moduleId
      );

      // Optimistically update students state
      const updateStudentData = (s: StudentOverview): StudentOverview => {
        const remainingCompleted = (s.completedLessonIds || []).filter(id => !moduleLessonIds.includes(id));
        const remainingRedoRequests = (s.redoCreativeChallengeLessonIds || []).filter(id => !moduleLessonIds.includes(id));
        const remainingSubs = (s.submissions || []).filter(
          sub => sub.courseId !== courseId || !moduleLessonIds.includes(sub.problemId)
        );
        const remainingCreativeSubs = (s.creativeSubmissions || []).filter(
          submission => submission.courseId !== courseId || !moduleLessonIds.includes(submission.lessonId)
        );

        // Update enrolledCourses list
        const updatedEnrolledCourses = (s.enrolledCourses || []).map(cp => {
          if (cp.courseId === courseId) {
            const courseLessons = targetCourse.modules?.flatMap(module => module.lessons || []) || [];
            const completedLessons = courseLessons.filter(lesson => remainingCompleted.includes(lesson.id)).length;
            const problemLessons = courseLessons.filter(lesson => lesson.type === 'problem');
            return {
              ...cp,
              completedLessons,
              problemsSolved: problemLessons.filter(lesson => remainingCompleted.includes(lesson.id)).length,
              progressPercentage: courseLessons.length > 0 ? Math.round((completedLessons / courseLessons.length) * 100) : 0,
              isCompleted: completedLessons === courseLessons.length && courseLessons.length > 0
            };
          }
          return cp;
        });

        return {
          ...s,
          completedLessonIds: remainingCompleted,
          redoCreativeChallengeLessonIds: remainingRedoRequests,
          completedLessonsCount: remainingCompleted.length,
          submissions: remainingSubs,
          submissionsCount: remainingSubs.length,
          creativeSubmissions: remainingCreativeSubs,
          enrolledCourses: updatedEnrolledCourses
        };
      };

      setStudents(prev => prev.map(s => s.uid === student.uid ? updateStudentData(s) : s));

      if (selectedStudentForDetails && selectedStudentForDetails.uid === student.uid) {
        setSelectedStudentForDetails(prev => prev ? updateStudentData(prev) : null);
      }

      setCourseResetNotification(`✓ Progress for "${moduleTitle}" for student ${student.displayName} has been reset.`);
      setTimeout(() => {
        setCourseResetNotification(null);
      }, 4500);

      setResetConfirmState({
        isOpen: false,
        student: null,
        courseId: '',
        courseTitle: '',
        moduleId: '',
        moduleTitle: '',
        completedCount: 0
      });
    } catch (err: any) {
      console.error('Failed to reset course progress:', err);
      alert(`Error resetting course progress: ${err.message || 'Unknown error'}`);
    } finally {
      setIsResettingCourse(false);
    }
  };

  // Load students & submissions when switching tabs
  useEffect(() => {
    console.log('DEBUG LOAD: activeTab=', activeTab, 'isInstructor=', isInstructor, 'currentUser.uid=', currentUser?.uid, 'assignedCourseIds=', assignedCourseIds);
    if (activeTab === 'students' || activeTab === 'instructor-progress') {
      loadStudents();
    } else if (activeTab === 'submissions') {
      loadSubmissions();
    } else if (activeTab === 'issues' && !isInstructor) {
      loadIssueReports();
    } else if (activeTab === 'instructors' && !isInstructor) {
      fetchInstructorsList().then(setInstructors).catch(() => setInstructors([]));
    }
  }, [activeTab]);

  const loadStudentSubmissionsForDetails = async (student: StudentOverview) => {
    const requestId = ++studentSubmissionsRequestId.current;
    setIsLoadingStudentSubmissions(true);
    setStudentSubmissionsLoadError(null);
    try {
      const firestoreSubmissions = await fetchStudentSubmissionsForAdmin(
        student.submissionOwnerUids || [student.uid]
      );
      const mergedSubmissions = Array.from(new Map(
        [...(student.submissions || []), ...firestoreSubmissions].map(submission => [
          submission.id || JSON.stringify(submission),
          submission
        ])
      ).values()).sort((first, second) =>
        new Date(second.timestamp || 0).getTime() - new Date(first.timestamp || 0).getTime()
      );
      const submissionsCount = firestoreSubmissions.length > 0
        ? mergedSubmissions.length
        : student.submissionsCount;

      setStudents(previous => previous.map(current => current.uid === student.uid
        ? { ...current, submissions: mergedSubmissions, submissionsCount }
        : current));
      if (studentSubmissionsRequestId.current === requestId) {
        setSelectedStudentForDetails(previous => previous?.uid === student.uid
          ? { ...previous, submissions: mergedSubmissions, submissionsCount }
          : previous);
      }
    } catch (error) {
      console.error('Failed to load student submissions:', error);
      if (studentSubmissionsRequestId.current === requestId) {
        setStudentSubmissionsLoadError(
          error instanceof Error ? error.message : 'Failed to load student submissions.'
        );
      }
    } finally {
      if (studentSubmissionsRequestId.current === requestId) {
        setIsLoadingStudentSubmissions(false);
      }
    }
  };

  const openStudentDetails = (student: StudentOverview) => {
    setSelectedStudentForDetails(student);
    setExpandedCourseId(student.enrolledCourses?.[0]?.courseId || null);
    setProctorStatusEdit(student.proctorStatus || 'CLEAN');
    setProctorNotesEdit(student.proctorNotes || '');
    setTabSwitchCountEdit(student.tabSwitchCount || 0);
    setProctorSaveSuccess(null);
    void loadStudentSubmissionsForDetails(student);
  };

  const handleQuickProctorStatus = async (
    student: StudentOverview,
    newStatus: ProctorStatus,
    overrideSwitchCount?: number
  ) => {
    const updatedSwitchCount = newStatus === 'CLEAN'
      ? 0
      : (overrideSwitchCount !== undefined ? overrideSwitchCount : (student.tabSwitchCount || 0));
    const timestamp = new Date().toLocaleTimeString();

    // Optimistically update local state
    setStudents(prev => prev.map(s => {
      if (s.uid === student.uid) {
        return {
          ...s,
          proctorStatus: newStatus,
          tabSwitchCount: updatedSwitchCount,
          proctorReviewedAt: timestamp,
          proctorReviewedBy: 'Admin'
        };
      }
      return s;
    }));

    if (selectedStudentForDetails && selectedStudentForDetails.uid === student.uid) {
      setSelectedStudentForDetails({
        ...selectedStudentForDetails,
        proctorStatus: newStatus,
        tabSwitchCount: updatedSwitchCount,
        proctorReviewedAt: timestamp,
        proctorReviewedBy: 'Admin'
      });
      setProctorStatusEdit(newStatus);
      if (overrideSwitchCount !== undefined) {
        setTabSwitchCountEdit(overrideSwitchCount);
      }
    }

    try {
      await updateStudentProctoringReview(student.uid, student.displayName, {
        proctorStatus: newStatus,
        tabSwitchCount: updatedSwitchCount,
        proctorNotes: student.proctorNotes,
        reviewedBy: 'Admin',
        email: student.email,
        regNo: student.regNo
      });
    } catch (e) {
      console.warn('Could not update proctor status:', e);
    }
  };

  const handleDeleteStudent = async (student: StudentOverview) => {
    if (!confirm(`Are you sure you want to delete ${student.displayName}? This cannot be undone.`)) return;

    try {
      await deleteStudentFromFirestore(student.uid);
      setStudents(prev => prev.filter(s => s.uid !== student.uid));
      if (selectedStudentForDetails?.uid === student.uid) {
        setSelectedStudentForDetails(null);
      }
    } catch (e) {
      console.error('Failed to delete student:', e);
      alert('Failed to delete student. Please try again.');
    }
  };

  const handleModuleDeadlineOverride = async (student: StudentOverview, courseId: string, moduleId: string, dateValue: string) => {
    const nextOverrides = { ...(student.moduleDeadlineOverrides || {}) };
    const nextCourseMap = { ...(nextOverrides[courseId] || {}) };

    if (dateValue) {
      nextCourseMap[moduleId] = dateValue;
      nextOverrides[courseId] = nextCourseMap;
    } else {
      delete nextCourseMap[moduleId];
      if (Object.keys(nextCourseMap).length === 0) {
        delete nextOverrides[courseId];
      } else {
        nextOverrides[courseId] = nextCourseMap;
      }
    }

    setStudents(prev => prev.map(s => s.uid === student.uid ? { ...s, moduleDeadlineOverrides: nextOverrides } : s));
    if (selectedStudentForDetails && selectedStudentForDetails.uid === student.uid) {
      setSelectedStudentForDetails({ ...selectedStudentForDetails, moduleDeadlineOverrides: nextOverrides });
    }

    await setStudentModuleDeadlineOverride(student.uid, courseId, moduleId, dateValue || null);

    const course = courses.find(item => item.id === courseId);
    const autoPenalty = getAutoCalculatedDeadlinePenalty(student, courseId, course);
    await updateStudentInternalAssessment({
      ...student,
      moduleDeadlineOverrides: nextOverrides,
      internalAssessments: student.internalAssessments || {}
    }, courseId, { deadlinePenaltyPercent: autoPenalty });
  };

  const handleStudentCodingTestScheduleUpdate = async (
    student: StudentOverview,
    courseId: string,
    testKey: 'codingTest1Date' | 'codingTest2Date',
    dateValue: string
  ) => {
    const course = courses.find(item => item.id === courseId);
    const availableProblemLessons = (course?.modules || [])
      .flatMap(module => module.lessons)
      .filter(lesson => lesson.type === 'problem');
    const desiredProblemId = testKey === 'codingTest1Date'
      ? (availableProblemLessons[0]?.id || course?.codingTestSchedule?.codingTest1ProblemId)
      : (availableProblemLessons[1]?.id || availableProblemLessons[0]?.id || course?.codingTestSchedule?.codingTest2ProblemId);

    const nextCourseSchedule = {
      ...(course?.codingTestSchedule || {})
    };

    if (dateValue) {
      nextCourseSchedule[testKey] = dateValue;
      if (desiredProblemId) {
        nextCourseSchedule[testKey === 'codingTest1Date' ? 'codingTest1ProblemId' : 'codingTest2ProblemId'] = desiredProblemId;
      }
    } else {
      delete nextCourseSchedule[testKey];
      delete nextCourseSchedule[testKey === 'codingTest1Date' ? 'codingTest1ProblemId' : 'codingTest2ProblemId'];
    }

    const nextCourses = courses.map(item => item.id === courseId ? { ...item, codingTestSchedule: nextCourseSchedule } : item);
    onUpdateCourses(nextCourses);
    setStudents(prev => prev.map(s => s.uid === student.uid ? { ...s, scheduledCodingTests: { ...((s.scheduledCodingTests || {})), [courseId]: nextCourseSchedule } } : s));
    if (selectedStudentForDetails && selectedStudentForDetails.uid === student.uid) {
      setSelectedStudentForDetails({ ...selectedStudentForDetails, scheduledCodingTests: { ...((selectedStudentForDetails.scheduledCodingTests || {})), [courseId]: nextCourseSchedule } });
    }

    try {
      const courseRef = doc(db, 'courses', courseId);
      await setDoc(courseRef, { codingTestSchedule: sanitizeForFirestore(nextCourseSchedule) }, { merge: true });
    } catch (e) {
      console.warn('Unable to save course coding test schedule:', e);
    }
  };

  const getDefaultInternalAssessment = (): CourseInternalAssessment => ({
    learningScore: 0,
    efficiencyScore: 0,
    deadlinePenaltyPercent: 0,
    codingTest1Enabled: false,
    codingTest1Marks: 0,
    codingTest2Enabled: false,
    codingTest2Marks: 0,
    totalInternalMarks: 0
  });

  const getAutoCalculatedDeadlinePenalty = (student: StudentOverview, courseId: string, course?: Course): number => {
    const courseModules = course?.modules || [];
    if (courseModules.length === 0) return 0;

    const penaltyModules = courseModules.filter(module => {
      const originalDeadline = module.endDate;
      if (!originalDeadline) return false;
      const extendedDeadline = student.moduleDeadlineOverrides?.[courseId]?.[module.id];
      if (extendedDeadline && new Date(extendedDeadline) > new Date(originalDeadline)) return true;
      return new Date(originalDeadline) < new Date() && !extendedDeadline;
    });

    return Math.min(10, penaltyModules.length * 10);
  };

  const getAutoCalculatedCodingTestMarks = (student: StudentOverview, courseId: string, course?: Course): {
    codingTest1Marks: number;
    codingTest2Marks: number;
    totalCodingTestMarks: number;
    problemDetails: { problemId: string; test: 'Coding Test 1' | 'Coding Test 2'; accepted: boolean; attempts: number; elapsedMinutes: number | null; marks: number }[];
  } => {
    const schedule: any = course?.codingTestSchedule || student?.scheduledCodingTests?.[courseId] || {};
    const normalizeProblemIds = (values: Array<string | undefined | null>) => Array.from(new Set(values.filter((value): value is string => !!value)));
    const parseSubmissionDate = (value?: string) => {
      if (!value) return 0;
      const direct = new Date(value);
      if (!Number.isNaN(direct.getTime())) return direct.getTime();

      const matched = value.match(/(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)?\s*,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
      if (matched) {
        const [, hh, mm, ss, meridiem, month, day, year] = matched;
        let hour = Number(hh);
        const minute = Number(mm);
        const second = Number(ss);
        const monthIndex = Number(month) - 1;
        const dom = Number(day);
        const fullYear = Number(year);
        if (meridiem) {
          const ampm = meridiem.toUpperCase();
          if (ampm === 'PM' && hour < 12) hour += 12;
          if (ampm === 'AM' && hour === 12) hour = 0;
        }
        return Date.UTC(fullYear, monthIndex, dom, hour, minute, second);
      }

      const isoMatch = value.match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
      if (isoMatch) {
        const [, year, month, day, hour, minute, second] = isoMatch;
        return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
      }

      return 0;
    };

    const getProblemIdsForSlot = (dateKey: 'codingTest1Date' | 'codingTest2Date', legacyKey: 'codingTest1ProblemId' | 'codingTest2ProblemId') => {
      const explicitDate = schedule[dateKey];
      const allTests = Array.isArray(schedule.tests) ? schedule.tests.filter((test: any) => test.enabled !== false) : [];
      const slotIndex = dateKey === 'codingTest1Date' ? 0 : 1;

      if (explicitDate) {
        const matchedTests = allTests.filter((test: any) => test.date === explicitDate);
        if (matchedTests.length > 0) {
          return normalizeProblemIds([
            schedule[legacyKey],
            ...matchedTests.flatMap((test: any) => Array.isArray(test.problemIds) ? test.problemIds : (test.problemId ? [test.problemId] : []))
          ]);
        }
      }

      const legacyProblemIds = normalizeProblemIds([schedule[legacyKey]]);
      if (legacyProblemIds.length > 0) return legacyProblemIds;

      if (allTests.length > 0) {
        const orderedTests = [...allTests].sort((a: any, b: any) => {
          const aTime = a.date ? new Date(a.date).getTime() : 0;
          const bTime = b.date ? new Date(b.date).getTime() : 0;
          return aTime - bTime;
        });
        const targetTest = orderedTests[slotIndex] || orderedTests[0];
        if (targetTest) {
          return normalizeProblemIds([
            ...(Array.isArray(targetTest.problemIds) ? targetTest.problemIds : (targetTest.problemId ? [targetTest.problemId] : [])),
            schedule[legacyKey]
          ]);
        }
      }

      return [];
    };

    const problemDetails: { problemId: string; test: 'Coding Test 1' | 'Coding Test 2'; accepted: boolean; attempts: number; elapsedMinutes: number | null; marks: number }[] = [];

    const getTimeBasedProblemScore = (problemIds: string[], test: 'Coding Test 1' | 'Coding Test 2') => {
      if (problemIds.length === 0) return 0;
      const problemScores = problemIds.map(problemId => {
        const submissions = (student.submissions || [])
          .filter(sub => sub.courseId === courseId && sub.problemId === problemId)
          .sort((a, b) => {
            const first = parseSubmissionDate((a as any).timestamp || (a as any).createdAt);
            const second = parseSubmissionDate((b as any).timestamp || (b as any).createdAt);
            return first - second;
          });
        if (submissions.length === 0) {
          problemDetails.push({ problemId, test, accepted: false, attempts: 0, elapsedMinutes: null, marks: 0 });
          return 0;
        }

        const accepted = submissions.filter(sub => sub.status === 'ACCEPTED' && !sub.isPractice);
        if (accepted.length === 0) {
          problemDetails.push({ problemId, test, accepted: false, attempts: submissions.length, elapsedMinutes: null, marks: 0 });
          return 0;
        }

        const acceptedAt = parseSubmissionDate(accepted[0].timestamp || (accepted[0] as any).createdAt);
        const firstAttemptAt = parseSubmissionDate(submissions[0].timestamp || (submissions[0] as any).createdAt);

        if (!acceptedAt || !firstAttemptAt) {
          problemDetails.push({ problemId, test, accepted: true, attempts: submissions.length, elapsedMinutes: null, marks: 0 });
          return 0;
        }

        const elapsedMinutes = Math.max(0, (acceptedAt - firstAttemptAt) / 60000);
        const timeScore = 25 * Math.max(0, 1 - (elapsedMinutes / 45));
        const marks = Math.min(25, Math.round(Math.max(5, timeScore)));
        problemDetails.push({ problemId, test, accepted: true, attempts: submissions.length, elapsedMinutes, marks });
        return marks;
      });

      return Math.min(25, problemScores.reduce((sum, score) => sum + score, 0));
    };

    const ct1ProblemIds = getProblemIdsForSlot('codingTest1Date', 'codingTest1ProblemId');
    const ct2ProblemIds = getProblemIdsForSlot('codingTest2Date', 'codingTest2ProblemId');
    const codingTest1Marks = getTimeBasedProblemScore(ct1ProblemIds, 'Coding Test 1');
    const codingTest2Marks = getTimeBasedProblemScore(ct2ProblemIds, 'Coding Test 2');
    const totalCodingTestMarks = Math.min(50, codingTest1Marks + codingTest2Marks);

    return { codingTest1Marks, codingTest2Marks, totalCodingTestMarks, problemDetails };
  };

  const computeInternalAssessment = (student: StudentOverview, courseId: string, course?: Course, allStudents: StudentOverview[] = students): CourseInternalAssessment => {
    const existing: Partial<CourseInternalAssessment> = student.internalAssessments?.[courseId] || {};

    if (courseId === 'python-programming') {
      const challengeScale25 = (completed: number, available: number): number => {
        if (available <= 0 || completed <= 0) return 0;
        const ratio = completed / available;
        if (ratio >= 1) return 25;

        if (available >= 13) {
          if (completed >= 11) return 22;
          if (completed >= 6) return 20;
          if (completed >= 4) return 15;
          if (completed >= 2) return 10;
          return 7;
        }

        if (available === 10) {
          if (completed >= 9) return 22;
          if (completed >= 5) return 20;
          if (completed >= 4) return 15;
          if (completed >= 2) return 10;
          return 7;
        }

        if (completed >= 6) return 22;
        if (completed >= 4) return 20;
        if (completed >= 2) return 10;
        return 7;
      };

      const findPythonUnitModule = (unitNumber: 'III' | 'IV' | 'V', fallbackId: string) =>
        course?.modules?.find(module => module.id === fallbackId) ||
        course?.modules?.find(module => new RegExp(`\\bUNIT\\s+${unitNumber}\\b`, 'i').test(module.title));

      const unit3Module = findPythonUnitModule('III', 'py-mod3');
      const unit4Module = findPythonUnitModule('IV', 'py-mod4');
      const unit5Module = findPythonUnitModule('V', 'py-mod5');
      const unit3Problems = (unit3Module?.lessons || []).filter(lesson => lesson.type === 'problem');
      const unit4Problems = (unit4Module?.lessons || []).filter(lesson => lesson.type === 'problem');
      const unit5Problems = (unit5Module?.lessons || []).filter(lesson => lesson.type === 'problem');

      const submissions = (student.submissions || []).filter(submission =>
        submission.courseId === courseId &&
        submission.status === 'ACCEPTED' &&
        !submission.isPractice
      );
      const completedProblemIds = new Set(student.completedLessonIds || []);

      const unit3To13Problems = unit3Problems;
      const unit4To7Problems = unit4Problems;
      const unit5To7Problems = unit5Problems;

      const countCompleted = (problems: Lesson[]) => problems.filter(problem => completedProblemIds.has(problem.id)).length;
      const unit3To13Score = challengeScale25(countCompleted(unit3To13Problems), unit3To13Problems.length);
      const challengeScale20 = (completed: number, available: number): number => {
        if (available <= 0 || completed <= 0) return 0;
        if (completed >= available) return 20;
        if (completed >= 6) return 18;
        if (completed >= 4) return 15;
        if (completed >= 2) return 10;
        return 7;
      };
      const unit4To7Score = challengeScale20(countCompleted(unit4To7Problems), unit4To7Problems.length);
      const unit5To7Score = challengeScale20(countCompleted(unit5To7Problems), unit5To7Problems.length);
      const completedUnit3To5Count = countCompleted(unit3To13Problems) + countCompleted(unit4To7Problems) + countCompleted(unit5To7Problems);

      const normalizeIdentity = (value?: string) => (value || '').trim().toLowerCase();
      const classStudents = (allStudents || []).filter(candidate => {
        if (candidate.role !== 'student') return false;
        if (normalizeIdentity(candidate.dept) !== normalizeIdentity(student.dept)) return false;
        if (normalizeIdentity(candidate.section) !== normalizeIdentity(student.section)) return false;
        if (normalizeIdentity(candidate.year) !== normalizeIdentity(student.year)) return false;
        return true;
      });
      const effectiveStrength = classStudents.length > 0 ? classStudents.length : 1;
      const classLabel: '60+' | '30+' | 'Under 30' = effectiveStrength >= 60 ? '60+' : effectiveStrength >= 30 ? '30+' : 'Under 30';

      const unitRubricProblemIds = new Set([
        ...unit3Problems,
        ...unit4Problems,
        ...unit5Problems
      ].map(problem => problem.id));

      const getWrongSubmissionCount = (candidate: StudentOverview) => (candidate.submissions || []).filter(submission =>
        submission.courseId === courseId &&
        !submission.isPractice &&
        submission.status !== 'ACCEPTED' &&
        unitRubricProblemIds.has(submission.problemId)
      ).length;

      const getAccuracyRank = () => {
        const sorted = [...classStudents].sort((first, second) => {
          const firstCount = getWrongSubmissionCount(first);
          const secondCount = getWrongSubmissionCount(second);
          if (firstCount !== secondCount) return firstCount - secondCount;
          return (first.regNo || first.displayName).localeCompare(second.regNo || second.displayName);
        });
        const index = sorted.findIndex(candidate => candidate.uid === student.uid);
        return index >= 0 ? index + 1 : effectiveStrength;
      };

      const accuracyRank = getAccuracyRank();
      const scaledRankLimit = (limit: number) => effectiveStrength >= 60
        ? limit
        : Math.max(1, Math.ceil(limit * effectiveStrength / 60));
      const accuracyScore = completedUnit3To5Count === 0 ? 0
        : accuracyRank <= scaledRankLimit(5) ? 20
        : accuracyRank <= scaledRankLimit(10) ? 18
        : accuracyRank <= scaledRankLimit(15) ? 17
        : accuracyRank <= scaledRankLimit(20) ? 15
        : accuracyRank <= scaledRankLimit(25) ? 13
        : accuracyRank <= scaledRankLimit(30) ? 12
        : accuracyRank <= scaledRankLimit(35) ? 11
        : accuracyRank <= scaledRankLimit(40) ? 10
        : accuracyRank <= scaledRankLimit(45) ? 8
        : accuracyRank <= scaledRankLimit(50) ? 7
        : accuracyRank <= scaledRankLimit(55) ? 6
        : 5;

      const parseExecutionSeconds = (value?: string): number | null => {
        if (!value) return null;
        const match = value.match(/[0-9]+(?:\.[0-9]+)?/);
        if (!match) return null;
        const parsed = Number(match[0]);
        if (!Number.isFinite(parsed)) return null;
        return value.toLowerCase().includes('ms') ? parsed / 1000 : parsed;
      };
      const acceptedExecutionTimes = submissions
        .map(submission => parseExecutionSeconds(submission.executionTime))
        .filter((value): value is number => value !== null);
      const fastestExecutionTime = acceptedExecutionTimes.length > 0
        ? Math.min(...acceptedExecutionTimes)
        : null;
      const getFastestAcceptedTime = (candidate: StudentOverview): number => {
        const times = (candidate.submissions || []).filter(submission =>
          submission.courseId === courseId &&
          submission.status === 'ACCEPTED' &&
          !submission.isPractice
        ).map(submission => parseExecutionSeconds(submission.executionTime)).filter((value): value is number => value !== null);
        return times.length > 0 ? Math.min(...times) : Number.POSITIVE_INFINITY;
      };

      const executionSorted = [...classStudents].sort((first, second) => {
        const firstTime = getFastestAcceptedTime(first);
        const secondTime = getFastestAcceptedTime(second);
        if (firstTime !== secondTime) return firstTime - secondTime;
        return (first.regNo || first.displayName).localeCompare(second.regNo || second.displayName);
      });
      const executionIndex = executionSorted.findIndex(candidate => candidate.uid === student.uid);
      const executionRank = executionIndex >= 0 ? executionIndex + 1 : effectiveStrength;
      const executionTimeScore = completedUnit3To5Count === 0 ? 0
        : executionRank <= scaledRankLimit(5) ? 10
        : executionRank <= scaledRankLimit(10) ? 8
        : executionRank <= scaledRankLimit(15) ? 7
        : executionRank <= scaledRankLimit(20) ? 6
        : executionRank <= scaledRankLimit(25) ? 5
        : executionRank <= scaledRankLimit(30) ? 4
        : executionRank <= scaledRankLimit(35) ? 3
        : executionRank <= scaledRankLimit(40) ? 2
        : executionRank <= scaledRankLimit(45) ? 2
        : executionRank <= scaledRankLimit(50) ? 1
        : executionRank <= scaledRankLimit(55) ? 1
        : 1;

      const deadlineScore = completedUnit3To5Count === 0 ? 0 : 5;
      const totalInternalMarks = Math.max(0, Math.min(100,
        unit3To13Score + unit4To7Score + unit5To7Score + accuracyScore + executionTimeScore + deadlineScore
      ));

      return {
        learningScore: unit3To13Score,
        efficiencyScore: accuracyScore,
        deadlinePenaltyPercent: 0,
        codingTest1Enabled: false,
        codingTest1Marks: 0,
        codingTest2Enabled: false,
        codingTest2Marks: 0,
        totalInternalMarks,
        pythonRubric: {
          unit3To13Score,
          unit4To7Score,
          unit5To7Score,
          accuracyScore,
          executionTimeScore,
          deadlineScore,
          classStrength: effectiveStrength,
          classLabel,
          unit3Solved: countCompleted(unit3To13Problems),
          unit3Available: unit3To13Problems.length,
          unit4Solved: countCompleted(unit4To7Problems),
          unit4Available: unit4To7Problems.length,
          unit5Solved: countCompleted(unit5To7Problems),
          unit5Available: unit5To7Problems.length
        }
      };
    }

    const courseModules = course?.modules || [];
    const schedule: any = course?.codingTestSchedule || student?.scheduledCodingTests?.[courseId] || {};
    const allTests = Array.isArray(schedule?.tests) ? schedule.tests.filter((test: any) => test.enabled !== false) : [];
    const hasTest1 = Boolean(
      schedule?.codingTest1Date ||
      schedule?.codingTest1ProblemId ||
      allTests[0] ||
      (Array.isArray(schedule?.tests) && schedule.tests.some((test: any) => test.date === schedule?.codingTest1Date || test.problemId === schedule?.codingTest1ProblemId || (Array.isArray(test.problemIds) && test.problemIds.includes(schedule?.codingTest1ProblemId))))
    );
    const hasTest2 = Boolean(
      schedule?.codingTest2Date ||
      schedule?.codingTest2ProblemId ||
      allTests[1] ||
      (Array.isArray(schedule?.tests) && schedule.tests.some((test: any) => test.date === schedule?.codingTest2Date || test.problemId === schedule?.codingTest2ProblemId || (Array.isArray(test.problemIds) && test.problemIds.includes(schedule?.codingTest2ProblemId))))
    );
    const totalLessons = courseModules.reduce((sum, module) => sum + (module.lessons?.length || 0), 0);
    const completedLessonsForCourse = courseModules.reduce((sum, module) => {
      return sum + module.lessons.filter(lesson => student.completedLessonIds.includes(lesson.id)).length;
    }, 0);
    const totalProblems = courseModules.reduce((sum, module) => sum + module.lessons.filter(lesson => lesson.type === 'problem').length, 0);
    const acceptedSubmissions = (student.submissions || []).filter(sub => sub.courseId === courseId && sub.status === 'ACCEPTED' && !sub.isPractice).length;
    const learningScore = totalLessons > 0 ? Math.min(25, Math.round((completedLessonsForCourse / totalLessons) * 25)) : 0;
    const efficiencyScore = totalProblems > 0 ? Math.min(25, Math.round((acceptedSubmissions / totalProblems) * 25)) : 0;
    const deadlinePenaltyPercent = getAutoCalculatedDeadlinePenalty(student, courseId, course);
    const autoCodingTestMarks = getAutoCalculatedCodingTestMarks(student, courseId, course);
    const resolveStoredMark = (storedValue: number | undefined, autoValue: number, isEnabled: boolean) => {
      if (!isEnabled) return 0;
      if (storedValue === undefined) return autoValue;
      if (storedValue === 0 && autoValue > 0) return autoValue;
      return storedValue;
    };
    const codingTest1Enabled = hasTest1 && (!!existing.codingTest1Enabled || autoCodingTestMarks.codingTest1Marks > 0 || !!schedule?.codingTest1Date || !!schedule?.codingTest1ProblemId);
    const codingTest2Enabled = hasTest2 && (!!existing.codingTest2Enabled || autoCodingTestMarks.codingTest2Marks > 0 || !!schedule?.codingTest2Date || !!schedule?.codingTest2ProblemId);
    const codingTest1Marks = resolveStoredMark(existing.codingTest1Marks, autoCodingTestMarks.codingTest1Marks, codingTest1Enabled);
    const codingTest2Marks = resolveStoredMark(existing.codingTest2Marks, autoCodingTestMarks.codingTest2Marks, codingTest2Enabled);
    const rawScore = learningScore + efficiencyScore + codingTest1Marks + codingTest2Marks;
    const penaltyAppliedScore = rawScore * (1 - (deadlinePenaltyPercent / 100));
    const totalInternalMarks = Math.max(0, Math.min(100, Math.round(penaltyAppliedScore)));

    return {
      learningScore,
      efficiencyScore,
      deadlinePenaltyPercent,
      codingTest1Enabled,
      codingTest1Marks: Math.min(25, codingTest1Marks),
      codingTest2Enabled,
      codingTest2Marks: Math.min(25, codingTest2Marks),
      totalInternalMarks
    };
  };

  const updateStudentInternalAssessment = async (student: StudentOverview, courseId: string, updatedFields: Partial<CourseInternalAssessment>) => {
    const course = courses.find(item => item.id === courseId);
    const baseAssessment = computeInternalAssessment(student, courseId, course);
    const autoDeadlinePenalty = getAutoCalculatedDeadlinePenalty(student, courseId, course);
    const rawScore =
      (updatedFields.learningScore ?? baseAssessment.learningScore) +
      (updatedFields.efficiencyScore ?? baseAssessment.efficiencyScore) +
      ((updatedFields.codingTest1Enabled ?? baseAssessment.codingTest1Enabled) ? (updatedFields.codingTest1Marks ?? baseAssessment.codingTest1Marks) : 0) +
      ((updatedFields.codingTest2Enabled ?? baseAssessment.codingTest2Enabled) ? (updatedFields.codingTest2Marks ?? baseAssessment.codingTest2Marks) : 0);
    const nextAssessment: CourseInternalAssessment = {
      ...baseAssessment,
      ...updatedFields,
      deadlinePenaltyPercent: autoDeadlinePenalty,
      totalInternalMarks: Math.max(0, Math.min(100, Math.round(rawScore * (1 - (autoDeadlinePenalty / 100)))))
    };

    const nextInternalAssessments = {
      ...(student.internalAssessments || {}),
      [courseId]: nextAssessment
    };

    setStudents(prev => prev.map(s => s.uid === student.uid ? { ...s, internalAssessments: nextInternalAssessments } : s));
    if (selectedStudentForDetails && selectedStudentForDetails.uid === student.uid) {
      setSelectedStudentForDetails({ ...selectedStudentForDetails, internalAssessments: nextInternalAssessments });
    }

    try {
      await setDoc(doc(db, 'users', student.uid), {
        internalAssessments: sanitizeForFirestore(nextInternalAssessments)
      }, { merge: true });
    } catch (e) {
      console.warn('Unable to save internal assessment to Firestore:', e);
    }
  };

  const handleSaveModalProctorReview = async () => {
    if (!selectedStudentForDetails) return;
    setIsSavingProctorReview(true);
    setProctorSaveSuccess(null);

    const timestamp = new Date().toLocaleString();
    try {
      await updateStudentProctoringReview(
        selectedStudentForDetails.uid,
        selectedStudentForDetails.displayName,
        {
          proctorStatus: proctorStatusEdit,
          proctorNotes: proctorNotesEdit,
          tabSwitchCount: tabSwitchCountEdit,
          reviewedBy: 'Admin'
        }
      );

      const updatedStudent: StudentOverview = {
        ...selectedStudentForDetails,
        proctorStatus: proctorStatusEdit,
        proctorNotes: proctorNotesEdit,
        tabSwitchCount: tabSwitchCountEdit,
        proctorReviewedAt: timestamp,
        proctorReviewedBy: 'Admin'
      };

      setSelectedStudentForDetails(updatedStudent);
      setStudents(prev => prev.map(s => s.uid === updatedStudent.uid ? updatedStudent : s));
      setProctorSaveSuccess('Proctoring status & review successfully saved!');
      setTimeout(() => setProctorSaveSuccess(null), 3000);
    } catch (e: any) {
      console.error('Failed to save proctor review:', e);
    } finally {
      setIsSavingProctorReview(false);
    }
  };

  // Seed File Upload Handlers
  const handleSeedFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSeedResult(null);
    setSeedErrors([]);
    setSeedPreviewRows([]);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      const { rows, errors } = parseSeedFile(text);
      setSeedPreviewRows(rows);
      setSeedErrors(errors);
    };
    reader.readAsText(file);
  };

  const handleConfirmSeed = async () => {
    if (seedPreviewRows.length === 0) return;
    setIsSeedingActive(true);
    setSeedResult(null);
    try {
      const result = await seedStudentsToFirestore(seedPreviewRows);
      setSeedResult(result);
      if (result.success > 0) {
        // Refresh student list after seeding
        await loadStudents(true);
      }
    } catch (e: any) {
      setSeedResult({ success: 0, failed: seedPreviewRows.length, errors: [e?.message || 'Unexpected error'] });
    } finally {
      setIsSeedingActive(false);
    }
  };

  const handleClearSeed = () => {
    setSeedPreviewRows([]);
    setSeedErrors([]);
    setSeedResult(null);
    // Clear the file input
    const fileInput = document.getElementById('seed-file-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const loadStudents = async (force = false) => {
    if (isLoadingStudentsRef.current || (hasLoadedStudents.current && !force)) return;
    isLoadingStudentsRef.current = true;
    setIsLoadingStudents(true);
    try {
      const data = await fetchAllStudentsFromFirestore(
        courses,
        isInstructor ? currentUser?.uid : undefined,
        isInstructor ? assignedCourseIds : undefined,
        !isInstructor
      );
      // If no Firestore records yet, provide mock preview
      if (data.length === 0) {
        setStudents([
          {
            uid: 'demo_alex',
            displayName: 'Alex Johnson',
            email: 'alex.j@example.com',
            role: 'student',
            xp: 250,
            streakDays: 4,
            completedLessonsCount: 4,
            submissionsCount: 6,
            lastActive: new Date().toISOString().split('T')[0],
            tabSwitchCount: 0,
            focusLossCount: 0,
            testExitAttempts: 0,
            proctorStatus: 'CLEAN',
            proctorNotes: '',
            completedLessonIds: ['dsa-arr-1', 'dsa-arr-prob-1', 'dsa-str-1', 'dsa-str-prob-1'],
            enrolledCourses: courses.map((c, i) => ({
              courseId: c.id,
              courseTitle: c.title,
              level: c.level,
              progressPercentage: i === 0 ? 50 : 20,
              completedLessons: i === 0 ? 4 : 1,
              totalLessons: 8,
              problemsSolved: i === 0 ? 2 : 1,
              totalProblems: 4,
              isCompleted: false,
              isEnrolled: true
            })),
            submissions: [
              {
                id: 'sub-demo-1',
                problemId: 'dsa-arr-prob-1',
                problemTitle: 'Challenge 1: Two Sum Target',
                courseId: 'dsa-comprehensive',
                courseTitle: 'Comprehensive DSA & Problem Solving',
                language: 'java',
                code: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        System.out.println("0 1");
    }
}`,
                status: 'ACCEPTED',
                passedTests: 2,
                totalTests: 2,
                executionTime: '0.04s',
                tabSwitchesDuringTest: 0,
                timestamp: 'Today, 10:30 AM'
              }
            ]
          },
          {
            uid: 'demo_sarah',
            displayName: 'Sarah Connor',
            email: 'sarah.c@example.com',
            role: 'student',
            xp: 400,
            streakDays: 7,
            completedLessonsCount: 6,
            submissionsCount: 9,
            lastActive: new Date().toISOString().split('T')[0],
            tabSwitchCount: 3,
            focusLossCount: 2,
            testExitAttempts: 1,
            proctorStatus: 'WARNING',
            proctorNotes: '3 tab switches during binary search; student cautioned.',
            completedLessonIds: ['dsa-arr-1', 'dsa-arr-prob-1', 'dsa-str-1', 'dsa-str-prob-1', 'fs-react-1'],
            enrolledCourses: courses.map((c, i) => ({
              courseId: c.id,
              courseTitle: c.title,
              level: c.level,
              progressPercentage: i === 0 ? 75 : 40,
              completedLessons: i === 0 ? 6 : 2,
              totalLessons: 8,
              problemsSolved: i === 0 ? 3 : 1,
              totalProblems: 4,
              isCompleted: false,
              isEnrolled: true
            })),
            submissions: [
              {
                id: 'sub-demo-2',
                problemId: 'dsa-str-prob-1',
                problemTitle: 'Valid Palindrome Checker',
                courseId: 'dsa-comprehensive',
                courseTitle: 'Comprehensive DSA & Problem Solving',
                language: 'python',
                code: `def is_palindrome(s):
    return s == s[::-1]`,
                status: 'ACCEPTED',
                passedTests: 3,
                totalTests: 3,
                executionTime: '0.02s',
                tabSwitchesDuringTest: 3,
                timestamp: 'Yesterday, 3:15 PM'
              }
            ]
          }
        ]);
      } else {
        setStudents(data);
      }
      hasLoadedStudents.current = true;
    } catch (e) {
      console.error('Failed to load students:', e);
    } finally {
      isLoadingStudentsRef.current = false;
      setIsLoadingStudents(false);
    }
  };

  const loadSubmissions = async () => {
    setIsLoadingSubmissions(true);
    try {
      const data = await fetchAllSubmissionsFromFirestore(50);
      setSubmissions(data);
    } catch (e) {
      console.error('Failed to load submissions:', e);
    } finally {
      setIsLoadingSubmissions(false);
    }
  };

  const loadIssueReports = async () => {
    setIsLoadingIssueReports(true);
    setIssueReportsError(null);
    try {
      setIssueReports(await fetchIssueReports());
    } catch (error) {
      console.error('Failed to load student issue reports:', error);
      setIssueReportsError('Could not load issue reports. Check Firestore access and try again.');
    } finally {
      setIsLoadingIssueReports(false);
    }
  };

  const handleIssueStatusChange = async (report: IssueReport, status: IssueReportStatus) => {
    setUpdatingIssueReportId(report.id);
    setIssueReportsError(null);
    try {
      await updateIssueReportStatus(report.id, status);
      setIssueReports(previous => previous.map(item =>
        item.id === report.id
          ? { ...item, status, updatedAt: new Date().toISOString() }
          : item
      ));
    } catch (error) {
      console.error('Failed to update student issue status:', error);
      setIssueReportsError(`Could not update "${report.title}". Check Firestore access and try again.`);
    } finally {
      setUpdatingIssueReportId(null);
    }
  };

  const handleAddIssueComment = async (report: IssueReport) => {
    const text = issueCommentDrafts[report.id] || '';
    if (!text.trim() || !currentUser || currentUser.role !== 'admin') return;
    setSavingIssueCommentId(report.id);
    setIssueReportsError(null);
    try {
      const comment = await addIssueReportComment(report.id, currentUser.username, text);
      setIssueReports(previous => previous.map(item =>
        item.id === report.id
          ? {
              ...item,
              adminComments: [...(item.adminComments || []), comment],
              updatedAt: comment.createdAt
            }
          : item
      ));
      setIssueCommentDrafts(previous => ({ ...previous, [report.id]: '' }));
    } catch (error) {
      console.error(`Failed to add a comment to issue "${report.id}":`, error);
      setIssueReportsError(`Could not add a comment to "${report.title}". Check Firestore access and try again.`);
    } finally {
      setSavingIssueCommentId(null);
    }
  };

  const handleLoadIssueScreenshot = async (report: IssueReport) => {
    setLoadingIssueScreenshotId(report.id);
    setIssueReportsError(null);
    try {
      const url = await getIssueReportScreenshotUrl(report.screenshotPath);
      setIssueScreenshotUrls(previous => ({ ...previous, [report.id]: url }));
    } catch (error) {
      console.error(`Failed to load screenshot for issue "${report.id}":`, error);
      setIssueReportsError(`Could not load the screenshot for "${report.title}". Check screenshot storage access and try again.`);
    } finally {
      setLoadingIssueScreenshotId(null);
    }
  };

  const generateId = () => Math.random().toString(36).substring(2, 9);

  const createArticleLesson = (): Lesson => ({
    id: `les-${generateId()}`,
    title: 'New Conceptual Guide',
    duration: '15 min',
    type: 'article',
    content: '<h3>Overview</h3><p>Explanation goes here.</p>'
  });

  const createProblemLesson = (): Lesson => ({
    id: `prob-${generateId()}`,
    title: 'Challenge: New Coding Problem',
    duration: '25 min',
    type: 'problem',
    content: '<h3>Problem Description</h3><p>Given an input, print output.</p>',
    problem: {
      difficulty: 'Easy',
      points: 50,
      testCases: [
        {
          id: `tc-${generateId()}`,
          input: '5',
          expectedOutput: '10',
          explanation: 'Sample Case'
        }
      ],
      starterTemplates: {
        javascript: `const fs = require('fs');
function solve() {
  const input = fs.readFileSync(0, 'utf-8').trim();
  console.log(input * 2);
}
solve();`,
        python: `import sys
def solve():
    n = int(sys.stdin.read().strip())
    print(n * 2)
solve()`
      }
    }
  });

  const insertLessonAt = (moduleIndex: number, lessonIndex: number, type: 'article' | 'problem') => {
    if (!editingCourse) return;
    const updatedModules = [...editingCourse.modules];
    const lessons = [...updatedModules[moduleIndex].lessons];
    lessons.splice(lessonIndex, 0, type === 'article' ? createArticleLesson() : createProblemLesson());
    updatedModules[moduleIndex] = { ...updatedModules[moduleIndex], lessons };
    setEditingCourse({ ...editingCourse, modules: updatedModules });
  };

  // Course Management
  const handleCreateCourse = () => {
    setCourseSaveError(null);
    const newCourse: Course = {
      id: `course-${generateId()}`,
      title: 'New Specialized Course',
      description: 'Comprehensive curriculum designed for modern tech interview and skills mastery.',
      level: 'Beginner',
      thumbnail: 'https://images.unsplash.com/photo-1517694712202-14dd9538aa97?w=800&q=80',
      tags: ['Programming', 'Judge0'],
      isLive: false,
      isPro: false,
      modules: [
        {
          id: `mod-${generateId()}`,
          title: 'Module 1: Foundations',
          lessons: [
            {
              id: `les-${generateId()}`,
              title: 'Getting Started Lesson',
              duration: '10 min',
              type: 'article',
              content: '<h3>Introduction</h3><p>Welcome to this course module.</p>'
            }
          ]
        }
      ]
    };
    setEditingCourse(newCourse);
    setIsEditingNew(true);
  };

  const handleEditCourse = (course: Course) => {
    setCourseSaveError(null);
    setEditingCourse(JSON.parse(JSON.stringify(course)));
    setIsEditingNew(false);
  };

  const handleSaveCourse = async () => {
    if (!editingCourse || isSavingCourse) return;

    const exists = courses.find(c => c.id === editingCourse.id);
    let updatedCourses: Course[];
    if (exists) {
      updatedCourses = courses.map(c => (c.id === editingCourse.id ? editingCourse : c));
    } else {
      updatedCourses = [editingCourse, ...courses];
    }

    setIsSavingCourse(true);
    setCourseSaveError(null);
    try {
      await saveCoursesToFirestore(updatedCourses);
      onUpdateCourses(updatedCourses, { skipFirestoreSave: true });
      setEditingCourse(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Firebase error';
      setCourseSaveError(`Could not publish this course to Firebase: ${message}`);
    } finally {
      setIsSavingCourse(false);
    }
  };

  const handleCourseJsonImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setCourseImportError(null);
    setCourseImportPreview(null);
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const imported = Array.isArray(parsed) ? parsed[0] : (Array.isArray(parsed.courses) ? parsed.courses[0] : parsed);
        if (!imported || typeof imported !== 'object') throw new Error('The JSON must contain a course object.');
        if (imported.id !== 'python-programming') throw new Error('The imported course ID must be python-programming.');
        if (!Array.isArray(imported.modules) || imported.modules.length === 0) throw new Error('The course must contain at least one module.');

        const lessonIds = imported.modules.flatMap((module: any) => Array.isArray(module.lessons) ? module.lessons.map((lesson: any) => lesson.id) : []);
        if (imported.modules.some((module: any) => !module.id || !module.title || !Array.isArray(module.lessons))) throw new Error('Every module needs an id, title, and lessons array.');
        if (imported.modules.some((module: any) => module.lessons.some((lesson: any) => !lesson.id || !lesson.title || !['article', 'video', 'problem', 'algorithm', 'pseudocode', 'flowchart', 'mcq'].includes(lesson.type)))) {
          throw new Error('Every lesson needs an id, title, and valid type.');
        }
        const duplicateLessonIds = lessonIds.filter((id: string, index: number) => lessonIds.indexOf(id) !== index);
        if (duplicateLessonIds.length > 0) throw new Error(`Duplicate lesson IDs found: ${Array.from(new Set(duplicateLessonIds)).join(', ')}`);

        const existing = courses.find(course => course.id === 'python-programming');
        const preview: Course = {
          ...imported,
          assignedInstructors: imported.assignedInstructors || existing?.assignedInstructors,
          codingTestSchedule: imported.codingTestSchedule || existing?.codingTestSchedule
        };
        setCourseImportPreview(preview);
      } catch (error: any) {
        setCourseImportError(error.message || 'Unable to read the course JSON file.');
      }
    };
    reader.onerror = () => setCourseImportError('Unable to read the selected file.');
    reader.readAsText(file);
  };

  const publishCourseJsonImport = async () => {
    if (!courseImportPreview) return;
    setIsPublishingCourseImport(true);
    try {
      const updatedCourses = courses.some(course => course.id === courseImportPreview.id)
        ? courses.map(course => course.id === courseImportPreview.id ? courseImportPreview : course)
        : [...courses, courseImportPreview];
      onUpdateCourses(updatedCourses);
      await saveCoursesToFirestore(updatedCourses);
      setCourseImportPreview(null);
      setCourseImportError(null);
      setExportSuccessMessage('Course JSON imported and published to Firebase successfully.');
      setTimeout(() => setExportSuccessMessage(null), 5000);
    } catch (error: any) {
      setCourseImportError(error.message || 'Failed to publish course JSON to Firebase.');
    } finally {
      setIsPublishingCourseImport(false);
    }
  };

  const handleDeleteCourse = (id: string) => {
    if (window.confirm('Are you sure you want to delete this course from catalog?')) {
      const updated = courses.filter(c => c.id !== id);
      onUpdateCourses(updated);
      saveCoursesToFirestore(updated).catch(() => {});
    }
  };

  const handleAssignInstructorToCourse = async (
    courseId: string,
    instructorEmail: string,
    instructorName?: string,
    instructorUid?: string
  ) => {
    const course = courses.find(c => c.id === courseId);
    const existing = course?.assignedInstructors || [];
    const newInst = { uid: instructorUid || `inst_${Date.now()}`, email: instructorEmail, name: instructorName || (instructorEmail ? instructorEmail.split('@')[0] : '') };
    if (existing.some(i => i.email.toLowerCase() === instructorEmail.toLowerCase())) return;
    const updatedCourses = courses.map(c => {
      if (c.id === courseId) {
        return { ...c, assignedInstructors: [...existing, newInst] };
      }
      return c;
    });
    onUpdateCourses(updatedCourses);
    await saveCoursesToFirestore(updatedCourses).catch(() => {});
    setAssignModalCourse(null);
  };

  // Lock student progress edits (admin protection)
  const [isProgressLocked, setIsProgressLocked] = useState<boolean>(false);

  const toggleProgressLock = () => {
    setIsProgressLocked(prev => !prev);
  };

  const getCurrentStudentInstructors = (student: StudentOverview) => {
    if (student.role !== 'student') return [];

    const latestStudentAssignment = [...(student.courseInstructorAssignments || [])]
      .filter(assignment => assignment.courseId && (!selectedCourseFilter || selectedCourseFilter === 'ALL' || assignment.courseId === selectedCourseFilter))
      .sort((first, second) => new Date(second.assignedAt || 0).getTime() - new Date(first.assignedAt || 0).getTime())[0];

    if (latestStudentAssignment) {
      const instructor = (student.assignedInstructors || []).find(item => item.uid === latestStudentAssignment.instructorId) ||
        instructors.find(item => item.uid === latestStudentAssignment.instructorId);
      return [{
        uid: latestStudentAssignment.instructorId,
        email: latestStudentAssignment.instructorEmail || instructor?.email,
        name: instructor?.name || latestStudentAssignment.instructorEmail || latestStudentAssignment.instructorId
      }];
    }

    const legacyAssignments = student.assignedInstructors || [];
    return legacyAssignments.length > 0 ? [legacyAssignments[legacyAssignments.length - 1]] : [];
  };

  const studentFilterOptions = useMemo(() => {
    const getValues = (field: 'dept' | 'section' | 'year') => Array.from(new Set(
      students
        .map(student => student[field]?.trim())
        .filter((value): value is string => Boolean(value))
    )).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    return {
      departments: getValues('dept'),
      sections: getValues('section'),
      years: getValues('year')
    };
  }, [students]);

  // Filtered lists
  const filteredStudents = useMemo(() => {
    const filtered = students.filter(s => {
    if (s.role !== 'student') return false;
    const matchesSearch = s.displayName.toLowerCase().includes(studentSearch.toLowerCase()) ||
      s.email.toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.regNo || '').toLowerCase().includes(studentSearch.toLowerCase());
    if (!matchesSearch) return false;

    if (studentDeptFilter !== 'ALL' && (s.dept || '').trim() !== studentDeptFilter) return false;
    if (studentSectionFilter !== 'ALL' && (s.section || '').trim() !== studentSectionFilter) return false;
    if (studentYearFilter !== 'ALL' && (s.year || '').trim() !== studentYearFilter) return false;

    // Instructor or Admin selected course filter
    if (selectedCourseFilter !== 'ALL') {
      const hasCourse = s.enrolledCourses?.some(c => c.courseId === selectedCourseFilter);
      if (!hasCourse) return false;
    }

    const selectedCourses = selectedCourseFilter === 'ALL'
      ? (s.enrolledCourses || [])
      : (s.enrolledCourses || []).filter(c => c.courseId === selectedCourseFilter);
    const progress = selectedCourses.length > 0
      ? Math.max(...selectedCourses.map(c => c.progressPercentage || 0))
      : 0;
    if (progressFilter === 'NOT_STARTED' && progress !== 0) return false;
    if (progressFilter === 'IN_PROGRESS' && (progress <= 0 || progress >= 100)) return false;
    if (progressFilter === 'COMPLETED' && progress < 100) return false;

    // Instructor Filter (Admin Only)
    if (!isInstructor && selectedInstructorFilter !== 'ALL') {
      const hasCourseWithInstructor = s.enrolledCourses?.some(cp => {
          const course = courses.find(c => c.id === cp.courseId);
          return (course?.assignedInstructors || []).some(i => i.uid === selectedInstructorFilter || i.email === selectedInstructorFilter);
      });
      if (!hasCourseWithInstructor) return false;
    }

    // Instructor scoping: only show students explicitly assigned to this instructor
    if (isInstructor) {
      if (s.uid === 'student_demo_uid' || s.email.toLowerCase() === 'student@bitwise.com' || s.displayName.toLowerCase() === 'demo student') {
        return false;
      }

      const currentInstId = currentUser?.uid || currentInstructorEmail || '';
      const relevantAssignments = (s.courseInstructorAssignments || []).filter((assignment: any) =>
        assignedCourseIds.includes(assignment.courseId) &&
        (selectedCourseFilter === 'ALL' || assignment.courseId === selectedCourseFilter)
      );
      const latestAssignmentsByCourse = Array.from(
        relevantAssignments.reduce((latest: Map<string, any>, assignment: any) => {
          const previous = latest.get(assignment.courseId);
          if (!previous || new Date(assignment.assignedAt || 0).getTime() > new Date(previous.assignedAt || 0).getTime()) {
            latest.set(assignment.courseId, assignment);
          }
          return latest;
        }, new Map<string, any>()).values()
      );

      const hasLatestStudentAssignment = latestAssignmentsByCourse.some((assignment: any) =>
        assignment.instructorId === currentInstId || assignment.instructorEmail?.toLowerCase() === currentInstructorEmail
      );

      const hasCourseOnlyFallback = latestAssignmentsByCourse.length === 0 &&
        (s.enrolledCourses || []).some((cp: any) => {
          if (!assignedCourseIds.includes(cp.courseId)) return false;
          const course = courses.find(item => item.id === cp.courseId);
          const normalizedCurrentEmail = String(currentInstructorEmail || '').trim().toLowerCase();
          return (course?.assignedInstructors || []).some(instructor =>
            instructor.uid === currentInstId || String(instructor.email || '').trim().toLowerCase() === normalizedCurrentEmail
          );
        });

      if (!hasLatestStudentAssignment && !hasCourseOnlyFallback) {
        return false;
      }
    }

    if (proctorFilter === 'ALL') return true;
    if (proctorFilter === 'SWITCHES') return (s.tabSwitchCount || 0) > 0;
    if (proctorFilter === 'FLAGGED') return s.proctorStatus === 'FLAGGED';
    if (proctorFilter === 'WARNING') return s.proctorStatus === 'WARNING';
    if (proctorFilter === 'EXCUSED') return s.proctorStatus === 'EXCUSED';
    if (proctorFilter === 'CLEAN') return s.proctorStatus === 'CLEAN' && (s.tabSwitchCount || 0) === 0;
    return true;
    });

    return filtered.sort((a, b) => {
      if (studentSort === 'NAME') return a.displayName.localeCompare(b.displayName);
      if (studentSort === 'LAST_ACTIVE') return new Date(b.lastActive || 0).getTime() - new Date(a.lastActive || 0).getTime();
      if (studentSort === 'ALERTS_DESC') {
        const aAlerts = (a.tabSwitchCount || 0) + (a.focusLossCount || 0) + (a.testExitAttempts || 0);
        const bAlerts = (b.tabSwitchCount || 0) + (b.focusLossCount || 0) + (b.testExitAttempts || 0);
        return bAlerts - aAlerts;
      }
      const getProgress = (student: StudentOverview) => {
        const selected = selectedCourseFilter === 'ALL'
          ? student.enrolledCourses || []
          : (student.enrolledCourses || []).filter(c => c.courseId === selectedCourseFilter);
        return selected.length > 0 ? Math.max(...selected.map(c => c.progressPercentage || 0)) : 0;
      };
      return getProgress(b) - getProgress(a);
    });
  }, [students, studentSearch, studentDeptFilter, studentSectionFilter, studentYearFilter, selectedCourseFilter, selectedInstructorFilter, progressFilter, studentSort, proctorFilter, isInstructor, courses, currentUser, currentInstructorEmail, assignedCourseIds]);

  const selectedReportCourse = selectedCourseFilter === 'ALL'
    ? undefined
    : courses.find(course => course.id === selectedCourseFilter);
  const reportModules = selectedReportCourse?.modules || [];
  const selectedReportModule = selectedModuleFilter === 'ALL'
    ? undefined
    : reportModules.find(module => module.id === selectedModuleFilter);
  const getStudentModuleProgress = (student: StudentOverview) => {
    if (!selectedReportCourse || !selectedReportModule) return null;
    const lessons = selectedReportModule.lessons || [];
    const completedLessons = lessons.filter(lesson =>
      student.completedLessonIds?.includes(lesson.id)
    );
    return { lessons, completedLessons };
  };
  const reportModuleSummary = useMemo(() => {
    if (!selectedReportModule) return null;
    const lessonIds = new Set(selectedReportModule.lessons.map(lesson => lesson.id));
    const completedCount = filteredStudents.reduce(
      (count, student) => count + (student.completedLessonIds || []).filter(id => lessonIds.has(id)).length,
      0
    );
    const challengeIds = new Set(
      selectedReportModule.lessons
        .filter(lesson => lesson.type === 'problem' || lesson.type === 'algorithm' ||
          lesson.type === 'pseudocode' || lesson.type === 'flowchart' || lesson.type === 'mcq')
        .map(lesson => lesson.id)
    );
    const completedChallengeCount = filteredStudents.reduce(
      (count, student) => count + (student.completedLessonIds || []).filter(id => challengeIds.has(id)).length,
      0
    );
    return {
      studentCount: filteredStudents.length,
      completedCount,
      possibleCount: filteredStudents.length * selectedReportModule.lessons.length,
      completedChallengeCount,
      possibleChallengeCount: filteredStudents.length * challengeIds.size
    };
  }, [selectedReportModule, filteredStudents]);

  const instructorProgress = useMemo(
    () => students.filter(student => student.role === 'instructor'),
    [students]
  );

  const filteredSubmissions = useMemo(() => submissions.filter(sub => {
    // If instructor, only show submissions for assigned courses
    if (isInstructor && sub.courseId && !assignedCourseIds.includes(sub.courseId)) {
      return false;
    }
    if (submissionFilter === 'ALL') return true;
    return sub.status === submissionFilter;
  }), [submissions, isInstructor, assignedCourseIds, submissionFilter]);

  // Derived state to check if all currently filtered students are selected
  const allFilteredSelected = useMemo(() => {
    if (filteredStudents.length === 0) return false;
    return filteredStudents.every(s => bulkSelectedUids.has(s.uid));
  }, [filteredStudents, bulkSelectedUids]);

  return (
    <div className="bg-slate-50 min-h-screen py-8">
      <div className="container mx-auto px-4 max-w-7xl">
        {/* Top Header Card */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className={`w-12 h-12 rounded-xl ${isInstructor ? 'bg-blue-600' : 'bg-slate-900'} text-white flex items-center justify-center text-xl shadow-md`}>
              <i className={`fa-solid ${isInstructor ? 'fa-chalkboard-user' : 'fa-gauge-high'}`}></i>
            </div>
            <div>
              {!isInstructor && (
                <button
                  onClick={toggleProgressLock}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                    isProgressLocked
                      ? 'bg-red-50 text-red-700 border border-red-200'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  }`}
                >
                  <i className={`fa-solid ${isProgressLocked ? 'fa-lock' : 'fa-lock-open'}`}></i>
                  {isProgressLocked ? 'Progress LOCKED' : 'Progress UNLOCKED'}
                </button>
              )}

              <div className="flex items-center gap-2 mt-1">
                <h1 className="text-2xl font-bold text-slate-900">
                  {isInstructor ? 'Instructor Teaching Portal' : 'Admin Control Center'}
                </h1>
                {isInstructor && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                    Instructor: Read-Only Curriculum
                  </span>
                )}
              </div>
              <p className="text-slate-500 text-sm mt-0.5">
                {isInstructor
                  ? 'Monitor student progress, track problem submissions, review proctoring integrity, and inspect lesson specifications for your assigned courses.'
                  : 'Manage curriculum, assign courses to instructors, review student progress, and monitor live submissions.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!isInstructor && (
              <>
                <button
                  type="button"
                  onClick={() => setShowJudge0Settings(true)}
                  className="px-3 py-2 bg-slate-800 text-white text-xs font-bold rounded-lg hover:bg-slate-950 cursor-pointer flex items-center gap-1.5"
                  title="Configure Judge0 code execution"
                >
                  <i className="fa-solid fa-server"></i>
                  Judge0 Settings
                </button>
                <button
                  onClick={async () => {
                    const data = await exportFirestoreToJSON();
                    console.log('Downloaded Firestore Data:', data);
                    alert('Downloading Firestore JSON...');
                  }}
                  className="px-3 py-2 bg-slate-800 text-white text-xs font-bold rounded-lg hover:bg-slate-950 cursor-pointer"
                >
                  Export DB
                </button>
                <button
                  onClick={async () => {
                    if (!window.confirm('Migrate: normalize missing assignedCourseIds / assignedInstructorId for students? This will NOT delete any user or progress data.')) return;
                    try {
                      const res = await sanitizeStudentAssignments();
                      alert(`Migration done. Updated: ${res.updated}, Skipped: ${res.skipped}, Errors: ${res.errors}`);
                    } catch (e: any) {
                      alert('Migration failed: ' + (e?.message || e));
                    }
                  }}
                  className="px-3 py-2 bg-amber-600 text-white text-xs font-bold rounded-lg hover:bg-amber-700 cursor-pointer"
                >
                  Migrate Assignment Fields
                </button>
                <button
                  type="button"
                  disabled={isRecoveringProgress}
                  onClick={async () => {
                    const shouldRecover = window.confirm(
                      'Recover missing completed coding lessons from accepted submissions in Firestore? This only adds matching non-practice lesson IDs for known student accounts, and does not alter existing completions.'
                    );
                    if (!shouldRecover) return;

                    setIsRecoveringProgress(true);
                    try {
                      const result = await recoverCompletionsFromAcceptedSubmissions(courses);
                      const displayedErrors = result.errors.slice(0, 8);
                      const omittedErrorCount = result.errors.length - displayedErrors.length;
                      const errors = result.errors.length
                        ? `\nFailed student records: ${result.errors.length}\n${displayedErrors.join('\n')}${omittedErrorCount > 0 ? `\n...and ${omittedErrorCount} more. See the browser console for the full list.` : ''}`
                        : '';
                      if (result.errors.length > 0) {
                        console.error('Some student progress records could not be recovered:', result.errors);
                      }
                      window.alert(
                        `Progress recovery finished.\nStudents updated: ${result.studentsUpdated}\nCompletions restored: ${result.completionsAdded}\nStudent records failed after retries: ${result.errors.length}${errors}`
                      );
                      if (result.studentsUpdated > 0) await loadStudents(true);
                    } catch (error) {
                      console.error('Failed to recover student progress from accepted submissions:', error);
                      window.alert(`Progress recovery failed: ${error instanceof Error ? error.message : String(error)}`);
                    } finally {
                      setIsRecoveringProgress(false);
                    }
                  }}
                  className="px-3 py-2 bg-emerald-700 text-white text-xs font-bold rounded-lg hover:bg-emerald-800 cursor-pointer disabled:cursor-wait disabled:opacity-60"
                >
                  {isRecoveringProgress ? 'Recovering Progress...' : 'Recover Accepted Completions'}
                </button>
              </>
            )}
            {/* Credentials Pill */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs text-slate-600 flex items-center gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  {isInstructor ? 'Instructor Account' : 'Admin Account'}
                </span>
                <span className="font-mono font-bold text-slate-800">
                  {isInstructor ? (currentUser?.email || 'instructor@bitwise.com') : DEFAULT_ADMIN_CREDENTIALS.email}
                </span>
              </div>
            </div>
            {currentUser?.role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  setPasswordChangeError(null);
                  setShowChangePassword(true);
                }}
                className="px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <i className="fa-solid fa-key mr-1.5"></i>Change Password
              </button>
            )}

            {/* Direct Logout */}
            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Are you sure you want to log out of the ${isInstructor ? 'Instructor Portal' : 'Admin Control Center'}?`)) {
                    onLogout();
                  }
                }}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-all cursor-pointer shadow-2xs hover:shadow-xs active:scale-95"
                title={`Log out of ${isInstructor ? 'Instructor' : 'Administrator'} account`}
                id="admin-direct-logout-btn"
              >
                <i className="fa-solid fa-arrow-right-from-bracket"></i>
                <span>Log Out</span>
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap border-b border-slate-200 mb-6 bg-white rounded-xl p-1.5 shadow-sm gap-1">
          <button
            onClick={() => { setActiveTab('courses'); setEditingCourse(null); }}
            className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
              activeTab === 'courses'
                ? isInstructor ? 'bg-blue-600 text-white shadow-sm' : 'bg-bitwise-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <i className="fa-solid fa-book"></i> {isInstructor ? `My Assigned Courses (${visibleCourses.length})` : `Course Management (${courses.length})`}
          </button>

          {!isInstructor && (
            <button
              onClick={() => { setActiveTab('instructors'); setEditingCourse(null); }}
              className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'instructors'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-chalkboard-user"></i> Instructors & Assignments
            </button>
          )}

          {!isInstructor && (
            <button
              onClick={() => { setActiveTab('instructor-progress'); setEditingCourse(null); }}
              className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'instructor-progress'
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-chart-line"></i> Instructor Progress
            </button>
          )}

          {!isInstructor && (
            <button
              onClick={() => { setActiveTab('coding-tests'); setEditingCourse(null); }}
              className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'coding-tests'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-flask"></i> Coding Tests
            </button>
          )}

          <button
            onClick={() => { setActiveTab('students'); setEditingCourse(null); }}
            className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
              activeTab === 'students'
                ? isInstructor ? 'bg-blue-600 text-white shadow-sm' : 'bg-bitwise-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <i className="fa-solid fa-users"></i> Student Progress Tracker
          </button>
          <button
            onClick={() => { setActiveTab('submissions'); setEditingCourse(null); }}
            className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
              activeTab === 'submissions'
                ? isInstructor ? 'bg-blue-600 text-white shadow-sm' : 'bg-bitwise-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <i className="fa-solid fa-terminal"></i> Live Submissions Log
          </button>

          {!isInstructor && (
            <button
              onClick={() => { setActiveTab('issues'); setEditingCourse(null); }}
              className={`flex-1 py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'issues' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-triangle-exclamation"></i> Student Issues
              {issueReports.filter(report => report.status === 'OPEN').length > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  activeTab === 'issues' ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-700'
                }`}>
                  {issueReports.filter(report => report.status === 'OPEN').length}
                </span>
              )}
            </button>
          )}

          {!isInstructor && (
            <button
              onClick={() => { setActiveTab('practice-problems'); setEditingCourse(null); }}
              className={`flex-1 min-w-[170px] py-2.5 px-4 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'practice-problems' ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <i className="fa-solid fa-dumbbell"></i> Practice Problems
            </button>
          )}

        </div>

        {activeTab === 'issues' && !isInstructor && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Student Issue Reports</h2>
                <p className="mt-1 text-sm text-slate-500">Review student-reported application issues and update their status.</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-slate-500">
                  {issueReports.filter(report => report.status === 'OPEN').length} open · {issueReports.filter(report => report.status === 'IN_PROGRESS').length} in progress · {issueReports.filter(report => report.status === 'CLOSED').length} closed
                </span>
                <button
                  type="button"
                  onClick={() => void loadIssueReports()}
                  disabled={isLoadingIssueReports}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <i className={`fa-solid fa-rotate mr-1.5 ${isLoadingIssueReports ? 'fa-spin' : ''}`}></i>
                  Refresh
                </button>
              </div>
            </div>

            {issueReportsError && (
              <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                {issueReportsError}
              </div>
            )}
            {isLoadingIssueReports ? (
              <div className="py-12 text-center text-sm text-slate-500">
                <i className="fa-solid fa-circle-notch fa-spin mr-2"></i>Loading student reports…
              </div>
            ) : issueReports.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 py-12 text-center text-sm text-slate-500">
                {issueReportsError ? 'Reports could not be loaded. Use Refresh to try again.' : 'No student issue reports have been submitted.'}
              </div>
            ) : (
              <div className="space-y-4">
                {issueReports.map(report => (
                  <article key={report.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-slate-900">{report.title}</h3>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600">{report.category}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{report.description}</p>
                        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                          <span><i className="fa-solid fa-user mr-1"></i>{report.studentName}</span>
                          <span><i className="fa-solid fa-envelope mr-1"></i>{report.studentEmail || 'No email provided'}</span>
                          {report.registrationNumber && <span>Reg. no: {report.registrationNumber}</span>}
                          {(report.department || report.section || report.year) && (
                            <span>{[report.department, report.section, report.year].filter(Boolean).join(' · ')}</span>
                          )}
                          <span>Submitted: {new Date(report.createdAt).toLocaleString()}</span>
                          {report.updatedAt !== report.createdAt && (
                            <span>Updated: {new Date(report.updatedAt).toLocaleString()}</span>
                          )}
                        </div>
                        <div className="mt-3">
                          {issueScreenshotUrls[report.id] ? (
                            <a
                              href={issueScreenshotUrls[report.id]}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-bold text-bitwise-700 hover:underline"
                            >
                              <i className="fa-solid fa-image"></i> View attached screenshot ({report.screenshotName})
                            </a>
                          ) : (
                            <button
                              type="button"
                              disabled={loadingIssueScreenshotId === report.id}
                              onClick={() => void handleLoadIssueScreenshot(report)}
                              className="inline-flex items-center gap-1.5 text-xs font-bold text-bitwise-700 hover:underline disabled:opacity-50"
                            >
                              <i className={`fa-solid ${loadingIssueScreenshotId === report.id ? 'fa-spinner fa-spin' : 'fa-image'}`}></i>
                              {loadingIssueScreenshotId === report.id ? 'Loading screenshot…' : `View attached screenshot (${report.screenshotName})`}
                            </button>
                          )}
                        </div>
                        {(report.adminComments || []).length > 0 && (
                          <div className="mt-4 space-y-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">Admin comments</h4>
                            {report.adminComments?.map((comment, index) => (
                              <div key={`${comment.createdAt}-${index}`} className="rounded-lg bg-blue-50 px-3 py-2">
                                <p className="whitespace-pre-wrap text-sm text-slate-700">{comment.text}</p>
                                <p className="mt-1 text-[11px] text-slate-500">
                                  {comment.author} · {new Date(comment.createdAt).toLocaleString()}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                        {currentUser?.role === 'admin' && (
                          <div className="mt-4">
                            <label htmlFor={`issue-comment-${report.id}`} className="block text-xs font-bold text-slate-600">
                              Add a comment for the student
                            </label>
                            <textarea
                              id={`issue-comment-${report.id}`}
                              maxLength={2000}
                              rows={2}
                              value={issueCommentDrafts[report.id] || ''}
                              onChange={event => setIssueCommentDrafts(previous => ({
                                ...previous,
                                [report.id]: event.target.value
                              }))}
                              placeholder="Write an update or ask the student for more information…"
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                            <button
                              type="button"
                              disabled={!issueCommentDrafts[report.id]?.trim() || savingIssueCommentId === report.id}
                              onClick={() => void handleAddIssueComment(report)}
                              className="mt-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {savingIssueCommentId === report.id ? 'Posting…' : 'Post comment'}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="shrink-0">
                      <label className="block text-xs font-semibold text-slate-600">
                        Status
                        <select
                          value={report.status}
                          disabled={updatingIssueReportId === report.id}
                          onChange={event => void handleIssueStatusChange(report, event.target.value as IssueReportStatus)}
                          className="mt-1 block min-w-36 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:opacity-60"
                        >
                          <option value="OPEN">Open</option>
                          <option value="IN_PROGRESS">In progress</option>
                          <option value="CLOSED">Closed</option>
                        </select>
                      </label>
                      {report.status !== 'CLOSED' && currentUser?.role === 'admin' && (
                        <button
                          type="button"
                          disabled={updatingIssueReportId === report.id}
                          onClick={() => void handleIssueStatusChange(report, 'CLOSED')}
                          className="mt-2 w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {updatingIssueReportId === report.id ? 'Closing…' : 'Close issue'}
                        </button>
                      )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'practice-problems' && !isInstructor && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
            <div className="mb-6">
              <h2 className="text-xl font-bold text-slate-900">Practice Problem Bank</h2>
              <p className="text-sm text-slate-500">Manage ungraded problems by course and topic. These are separate from the graded curriculum.</p>
            </div>
            <div className="grid md:grid-cols-4 gap-3 mb-6">
              <select value={practiceCourseId} onChange={event => setPracticeCourseId(event.target.value)} className="border border-slate-300 rounded-xl px-3 py-2 text-sm">
                <option value="">Select course</option>
                {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
              </select>
              <input value={practiceTopic} onChange={event => setPracticeTopic(event.target.value)} placeholder="Topic (e.g. Arrays)" className="border border-slate-300 rounded-xl px-3 py-2 text-sm" />
              <input value={practiceTitle} onChange={event => setPracticeTitle(event.target.value)} placeholder="Problem title" className="border border-slate-300 rounded-xl px-3 py-2 text-sm" />
              <button
                type="button"
                disabled={!practiceCourseId || !practiceTopic.trim() || !practiceTitle.trim()}
                onClick={() => {
                  const target = courses.find(course => course.id === practiceCourseId);
                  if (!target) return;
                  const source = target.modules.flatMap(module => module.lessons).find(lesson => lesson.type === 'problem');
                  const problem: PracticeProblem = {
                    ...(source || { id: '', duration: '15 min', type: 'problem', language: 'python' }),
                    id: `practice-${Date.now()}`,
                    title: practiceTitle.trim(),
                    type: 'problem',
                    isPractice: true,
                    topic: practiceTopic.trim(),
                    problem: source?.problem || { difficulty: 'Easy', testCases: [] }
                  };
                  onUpdateCourses(courses.map(course => course.id === target.id
                    ? { ...course, practiceProblems: [...(course.practiceProblems || []), problem] }
                    : course));
                  setPracticeTitle('');
                }}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white font-bold text-sm rounded-xl"
              >
                <i className="fa-solid fa-plus mr-1"></i> Add Problem
              </button>
            </div>
            <div className="space-y-3">
              {courses.map(course => (course.practiceProblems || []).map(problem => (
                <div key={`${course.id}-${problem.id}`} className="flex items-center justify-between gap-4 border border-slate-200 rounded-xl p-4">
                  <div>
                    <div className="font-bold text-slate-900">{problem.title}</div>
                    <div className="text-xs text-slate-500">{course.title} · {problem.topic}</div>
                  </div>
                  <button type="button" onClick={() => onUpdateCourses(courses.map(item => item.id === course.id ? { ...item, practiceProblems: (item.practiceProblems || []).filter(entry => entry.id !== problem.id) } : item))} className="text-xs font-bold text-red-600 hover:text-red-700">
                    Delete
                  </button>
                </div>
              )))}
            </div>
          </div>
        )}

        {activeTab === 'coding-tests' && !isInstructor && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Coding Test Manager</h2>
                <p className="text-sm text-slate-500">Add, update, or remove individual coding test entries per course without editing the whole course curriculum.</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextCourses = [...courses].map(course => {
                    const currentTests = course.codingTestSchedule?.tests || [];
                    const defaultProblem = course.modules.flatMap(m => m.lessons).find(l => l.type === 'problem');
                    const nextEntry = {
                      id: `ct-${Date.now()}`,
                      title: `Coding Test ${currentTests.length + 1}`,
                      date: new Date().toISOString().slice(0, 10),
                      problemId: defaultProblem?.id,
                      problemIds: defaultProblem ? [defaultProblem.id] : [],
                      enabled: true
                    };
                    return {
                      ...course,
                      codingTestSchedule: {
                        ...(course.codingTestSchedule || {}),
                        tests: [...currentTests, nextEntry]
                      }
                    };
                  });
                  onUpdateCourses(nextCourses);
                }}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl"
              >
                <i className="fa-solid fa-plus mr-1"></i> Add Test
              </button>
            </div>

            <div className="space-y-4">
              {courses.map(course => {
                const tests = course.codingTestSchedule?.tests || [];
                if (tests.length === 0) {
                  return (
                    <div key={course.id} className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50 text-sm text-slate-500">
                      {course.title} — no coding tests configured yet.
                    </div>
                  );
                }

                return (
                  <div key={course.id} className="border border-slate-200 rounded-xl p-4 bg-slate-50">
                    <div className="font-bold text-slate-900 mb-3">{course.title}</div>
                    <div className="space-y-3">
                      {tests.map((test) => {
                        const problemIds = Array.isArray(test.problemIds) && test.problemIds.length > 0
                          ? test.problemIds
                          : test.problemId ? [test.problemId] : [];

                        return (
                          <div key={test.id} className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
                            <div className="flex items-center justify-between gap-3">
                              <input
                                value={test.title}
                                onChange={(e) => {
                                  const nextCourses = courses.map(item => item.id === course.id ? {
                                    ...item,
                                    codingTestSchedule: {
                                      ...(item.codingTestSchedule || {}),
                                      tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? { ...entry, title: e.target.value } : entry)
                                    }
                                  } : item);
                                  onUpdateCourses(nextCourses);
                                }}
                                className="font-bold text-sm text-slate-800 bg-transparent border-b border-slate-200 focus:border-bitwise-500 outline-none flex-1"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextCourses = courses.map(item => item.id === course.id ? {
                                    ...item,
                                    codingTestSchedule: {
                                      ...(item.codingTestSchedule || {}),
                                      tests: (item.codingTestSchedule?.tests || []).filter(entry => entry.id !== test.id)
                                    }
                                  } : item);
                                  onUpdateCourses(nextCourses);
                                }}
                                className="text-red-600 text-xs font-bold"
                              >
                                Delete
                              </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                              <label className="text-xs text-slate-600">
                                <span className="block mb-1 font-bold">Date</span>
                                <input
                                  type="date"
                                  value={test.date || ''}
                                  onChange={(e) => {
                                    const nextCourses = courses.map(item => item.id === course.id ? {
                                      ...item,
                                      codingTestSchedule: {
                                        ...(item.codingTestSchedule || {}),
                                        tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? { ...entry, date: e.target.value } : entry)
                                      }
                                    } : item);
                                    onUpdateCourses(nextCourses);
                                  }}
                                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm"
                                />
                              </label>
                              <label className="text-xs text-slate-600 md:col-span-2">
                                <span className="block mb-1 font-bold">Problem(s)</span>
                                <div className="space-y-2">
                                  {problemIds.length === 0 && (
                                    <div className="text-xs text-slate-500">No problem selected yet.</div>
                                  )}
                                  {problemIds.map((problemId, problemIndex) => (
                                    <div key={`${test.id}-problem-${problemIndex}`} className="flex items-center gap-2">
                                      <select
                                        value={problemId || ''}
                                        onChange={(e) => {
                                          const nextProblemIds = [...problemIds];
                                          nextProblemIds[problemIndex] = e.target.value;
                                          const nextCourses = courses.map(item => item.id === course.id ? {
                                            ...item,
                                            codingTestSchedule: {
                                              ...(item.codingTestSchedule || {}),
                                              tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? {
                                                ...entry,
                                                problemId: nextProblemIds.find(Boolean) || '',
                                                problemIds: nextProblemIds
                                              } : entry)
                                            }
                                          } : item);
                                          onUpdateCourses(nextCourses);
                                        }}
                                        className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm"
                                      >
                                        <option value="">Select problem</option>
                                        {course.modules.flatMap(module => module.lessons).filter(lesson => lesson.type === 'problem').map(problem => (
                                          <option key={problem.id} value={problem.id}>{problem.title}</option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextProblemIds = problemIds.filter((_, index) => index !== problemIndex);
                                          const nextCourses = courses.map(item => item.id === course.id ? {
                                            ...item,
                                            codingTestSchedule: {
                                              ...(item.codingTestSchedule || {}),
                                              tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? {
                                                ...entry,
                                                problemId: nextProblemIds.find(Boolean) || '',
                                                problemIds: nextProblemIds
                                              } : entry)
                                            }
                                          } : item);
                                          onUpdateCourses(nextCourses);
                                        }}
                                        className="text-red-600 text-xs font-bold whitespace-nowrap"
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextProblemIds = [...problemIds, ''];
                                      const nextCourses = courses.map(item => item.id === course.id ? {
                                        ...item,
                                        codingTestSchedule: {
                                          ...(item.codingTestSchedule || {}),
                                          tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? {
                                            ...entry,
                                            problemId: nextProblemIds.find(Boolean) || '',
                                            problemIds: nextProblemIds
                                          } : entry)
                                        }
                                      } : item);
                                      onUpdateCourses(nextCourses);
                                    }}
                                    className="mt-2 inline-flex items-center px-2.5 py-1.5 rounded-lg border border-dashed border-amber-300 bg-amber-50 text-amber-700 text-[10px] font-bold uppercase tracking-wide"
                                  >
                                    <i className="fa-solid fa-plus mr-1"></i> Add Problem
                                  </button>
                                </div>
                              </label>
                            </div>
                            <label className="text-xs text-slate-600 flex items-center gap-2 pt-1">
                              <input
                                type="checkbox"
                                checked={test.enabled !== false}
                                onChange={(e) => {
                                  const nextCourses = courses.map(item => item.id === course.id ? {
                                    ...item,
                                    codingTestSchedule: {
                                      ...(item.codingTestSchedule || {}),
                                      tests: (item.codingTestSchedule?.tests || []).map(entry => entry.id === test.id ? { ...entry, enabled: e.target.checked } : entry)
                                    }
                                  } : item);
                                  onUpdateCourses(nextCourses);
                                }}
                              />
                              Active
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 1: COURSE MANAGEMENT */}
        {activeTab === 'courses' && (
          <div>
            {editingCourse ? (
              /* COURSE EDITOR FORM */
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
                <div className="flex justify-between items-center pb-4 border-b border-slate-200 mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">
                      {isInstructor ? `Curriculum Inspection: ${editingCourse.title}` : (isEditingNew ? 'Create New Course' : `Edit Course: ${editingCourse.title}`)}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {isInstructor
                        ? 'Read-only view of course syllabus, modules, and coding problem specifications.'
                        : 'Configure curriculum, modules, and coding challenges.'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {isInstructor ? (
                      <button
                        onClick={() => setEditingCourse(null)}
                        className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold rounded-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
                      >
                        <i className="fa-solid fa-arrow-left"></i> Back to My Courses
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => setEditingCourse(null)}
                          disabled={isSavingCourse}
                          className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-bold rounded-lg hover:bg-slate-100 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleSaveCourse}
                          disabled={isSavingCourse}
                          className="px-5 py-2 bg-bitwise-600 hover:bg-bitwise-700 text-white text-sm font-bold rounded-lg shadow-sm cursor-pointer disabled:cursor-wait disabled:opacity-60"
                        >
                          {isSavingCourse ? 'Publishing...' : 'Save & Publish'}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {courseSaveError && (
                  <div role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
                    <i className="fa-solid fa-triangle-exclamation mr-2"></i>
                    {courseSaveError}
                  </div>
                )}

                {isInstructor && (
                  <div className="mb-6 p-4 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 flex items-start gap-3">
                    <i className="fa-solid fa-shield-halved text-blue-600 mt-0.5 text-base shrink-0"></i>
                    <div>
                      <div className="font-bold text-sm">Instructor Read-Only Inspection Mode</div>
                      <p className="text-slate-600 mt-0.5 leading-relaxed">
                        As an instructor, you can inspect lesson descriptions, problem test cases, and starter templates for your assigned course. Adding, editing, or deleting course lessons and modules is restricted to administrators.
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                  <div className="md:col-span-2 space-y-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                        Course Title
                      </label>
                      <input
                        type="text"
                        readOnly={isInstructor}
                        value={editingCourse.title}
                        onChange={e => setEditingCourse({ ...editingCourse, title: e.target.value })}
                        className={`w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-bitwise-500 outline-none ${isInstructor ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                        Description
                      </label>
                      <textarea
                        rows={3}
                        readOnly={isInstructor}
                        value={editingCourse.description}
                        onChange={e => setEditingCourse({ ...editingCourse, description: e.target.value })}
                        className={`w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-bitwise-500 outline-none ${isInstructor ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                        Assigned Instructor
                      </label>
                      {isInstructor ? (
                        <div className="p-2.5 bg-blue-50/50 border border-blue-200 rounded-lg text-xs font-bold text-blue-900 flex items-center gap-2 flex-wrap">
                          <i className="fa-solid fa-chalkboard-user text-blue-600"></i>
                          <span>
                            {(editingCourse.assignedInstructors?.length ? editingCourse.assignedInstructors.map(i => i.name || i.email).join(', ') : 'Assigned Instructors')}
                            {editingCourse.assignedInstructors?.[0] ? ` (${editingCourse.assignedInstructors.map(i => i.email).join(', ')})` : ''}
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2 items-center">
                          {(editingCourse.assignedInstructors || []).map((inst, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded text-[11px] font-bold">
                              {inst.name || inst.email.split('@')[0]}
                              <button type="button" onClick={() => setEditingCourse({ ...editingCourse, assignedInstructors: (editingCourse.assignedInstructors || []).filter((_, i) => i !== idx) })} className="text-blue-600 hover:text-red-600 ml-0.5" title="Remove"><i className="fa-solid fa-xmark text-[10px]"></i></button>
                            </span>
                          ))}
                          <input
                            type="text"
                            placeholder="instructor@bitwise.com"
                            value=""
                            onChange={e => {
                              const val = e.target.value.trim();
                              if (!val) return;
                              if (val.includes('@')) {
                                const existing = (editingCourse.assignedInstructors || []);
                                if (existing.some(i => i.email.toLowerCase() === val.toLowerCase())) return;
                                const newUid = `inst_${Date.now()}_${Math.floor(Math.random()*10000)}`;
                                setEditingCourse({
                                  ...editingCourse,
                                  assignedInstructors: [...existing, { uid: newUid, email: val, name: val.split('@')[0] }]
                                });
                                e.target.value = '';
                              }
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') { e.preventDefault(); const val = (e.target as HTMLInputElement).value.trim(); if (val && val.includes('@')) { const existing = (editingCourse.assignedInstructors || []); if (!existing.some(i => i.email.toLowerCase() === val.toLowerCase())) { setEditingCourse({ ...editingCourse, assignedInstructors: [...existing, { uid: `inst_${Date.now()}`, email: val, name: val.split('@')[0] }] }); } (e.target as HTMLInputElement).value = ''; } }
                            }}
                            className="flex-1 min-w-[140px] p-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-bitwise-500 outline-none"
                          />
                          <span className="text-xs text-slate-500 whitespace-nowrap">Add Email</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                        Difficulty Level
                      </label>
                      <select
                        disabled={isInstructor}
                        value={editingCourse.level}
                        onChange={e => setEditingCourse({ ...editingCourse, level: e.target.value as any })}
                        className={`w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-bitwise-500 outline-none ${isInstructor ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                      >
                        <option value="Beginner">Beginner</option>
                        <option value="Intermediate">Intermediate</option>
                        <option value="Advanced">Advanced</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                        Thumbnail Image URL
                      </label>
                      <input
                        type="text"
                        readOnly={isInstructor}
                        value={editingCourse.thumbnail}
                        onChange={e => setEditingCourse({ ...editingCourse, thumbnail: e.target.value })}
                        className={`w-full p-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-bitwise-500 outline-none ${isInstructor ? 'bg-slate-50 text-slate-600 cursor-not-allowed' : ''}`}
                      />
                    </div>

                    <div className="flex gap-4 pt-2">
                      <label className={`flex items-center gap-2 text-xs font-bold text-slate-700 ${isInstructor ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          disabled={isInstructor}
                          checked={editingCourse.isLive || false}
                          onChange={e => setEditingCourse({ ...editingCourse, isLive: e.target.checked })}
                          className="w-4 h-4 rounded text-bitwise-600"
                        />
                        Live Class
                      </label>
                      <label className={`flex items-center gap-2 text-xs font-bold text-slate-700 ${isInstructor ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          disabled={isInstructor}
                          checked={editingCourse.isPro || false}
                          onChange={e => setEditingCourse({ ...editingCourse, isPro: e.target.checked })}
                          className="w-4 h-4 rounded text-bitwise-600"
                        />
                        PRO Tier
                      </label>
                    </div>
                  </div>
                </div>

                {/* Modules & Lessons */}
                <div className="border-t border-slate-200 pt-6">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="text-base font-bold text-slate-900">
                      Curriculum Modules ({editingCourse.modules.length})
                    </h3>
                    {!isInstructor && (
                      <button
                        onClick={() => {
                          const newMod: Module = {
                            id: `mod-${generateId()}`,
                            title: `Module ${editingCourse.modules.length + 1}: New Topic`,
                            lessons: []
                          };
                          setEditingCourse({
                            ...editingCourse,
                            modules: [...editingCourse.modules, newMod]
                          });
                        }}
                        className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                      >
                        <i className="fa-solid fa-plus"></i> Add Module
                      </button>
                    )}
                  </div>

                  <div className="space-y-4">
                    {editingCourse.modules.map((mod, mIdx) => {
                      const moduleCounts = getModuleCurriculumCounts(mod);
                      return (
                      <div key={mod.id} className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                        <div className="flex justify-between items-center mb-3">
                          <div className="flex-1 min-w-0 mr-4">
                            <input
                              value={mod.title}
                              readOnly={isInstructor}
                              onChange={e => {
                                const updated = [...editingCourse.modules];
                                updated[mIdx].title = e.target.value;
                                setEditingCourse({ ...editingCourse, modules: updated });
                              }}
                              className={`font-bold text-sm bg-transparent border-b border-transparent ${isInstructor ? 'cursor-default' : 'hover:border-slate-300 focus:border-bitwise-500'} outline-none w-full text-slate-900`}
                            />
                            <div className="mt-1 text-[10px] text-slate-500">
                              {moduleCounts.lessons} lessons · {moduleCounts.challenges} challenges
                            </div>
                          </div>
                          {!isInstructor && (
                            <button
                              onClick={() => {
                                const updated = editingCourse.modules.filter((_, i) => i !== mIdx);
                                setEditingCourse({ ...editingCourse, modules: updated });
                              }}
                              className="text-red-500 text-xs hover:underline cursor-pointer"
                            >
                              Delete Module
                            </button>
                          )}
                        </div>

                        <div className="flex gap-2 text-xs mb-2 mt-1">
                          <span className="text-slate-400">Start:</span>
                          <input
                            type="date"
                            disabled={isInstructor}
                            value={mod.startDate || ''}
                            onChange={e => { const updated = [...editingCourse.modules]; updated[mIdx].startDate = e.target.value; setEditingCourse({ ...editingCourse, modules: updated }); }}
                            className={`text-xs border border-slate-300 rounded px-1 py-0.5 ${isInstructor ? 'bg-slate-100 text-slate-500' : ''}`}
                          />
                          <span className="text-slate-400">End:</span>
                          <input
                            type="date"
                            disabled={isInstructor}
                            value={mod.endDate || ''}
                            onChange={e => { const updated = [...editingCourse.modules]; updated[mIdx].endDate = e.target.value; setEditingCourse({ ...editingCourse, modules: updated }); }}
                            className={`text-xs border border-slate-300 rounded px-1 py-0.5 ${isInstructor ? 'bg-slate-100 text-slate-500' : ''}`}
                          />
                        </div>

                        {!isInstructor && (
                          <label className="mb-3 flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={mod.unlockedForAllStudents || false}
                              onChange={e => {
                                const updated = [...editingCourse.modules];
                                updated[mIdx] = { ...updated[mIdx], unlockedForAllStudents: e.target.checked };
                                setEditingCourse({ ...editingCourse, modules: updated });
                              }}
                              className="mt-0.5 accent-blue-600"
                            />
                            <span>
                              <span className="block font-bold">Bypass lesson prerequisites for enrolled students</span>
                              <span className="text-blue-700">Students can access the Unit only between its Start and End dates. Click Save &amp; Publish to apply.</span>
                            </span>
                          </label>
                        )}

                        {/* Lessons in this module */}
                        <div className="space-y-2 pl-2">
                          {mod.lessons.map((lesson, lIdx) => {
                            const isProblem = lesson.type === 'problem';
                            const isCreativeChallenge = lesson.type === 'algorithm' || lesson.type === 'pseudocode' || lesson.type === 'flowchart' || lesson.type === 'mcq';
                            const tcCount = lesson.problem?.testCases?.length || 0;
                            const sampleCount = lesson.problem?.testCases?.filter(t => !t.isHidden).length || 0;
                            const hiddenCount = lesson.problem?.testCases?.filter(t => t.isHidden).length || 0;

                            return (
                              <React.Fragment key={lesson.id}>
                                {!isInstructor && (
                                  <div className="flex items-center gap-2 px-1 -mb-1">
                                    <span className="text-[10px] text-slate-400 font-semibold">Insert before:</span>
                                    <button
                                      onClick={() => insertLessonAt(mIdx, lIdx, 'article')}
                                      className="text-[10px] text-slate-600 hover:text-bitwise-700 font-bold cursor-pointer"
                                    >
                                      + Article
                                    </button>
                                    <button
                                      onClick={() => insertLessonAt(mIdx, lIdx, 'problem')}
                                      className="text-[10px] text-amber-700 hover:text-amber-900 font-bold cursor-pointer"
                                    >
                                      + Problem
                                    </button>
                                  </div>
                                )}
                                <div className={`p-3 rounded-xl border space-y-2.5 transition-all ${
                                      isProblem ? 'bg-amber-50/20 border-amber-200' : isCreativeChallenge ? 'bg-cyan-50/30 border-cyan-200' : 'bg-white border-slate-200'
                                }`}>
                                <div className="flex items-center justify-between gap-3">
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                                    isProblem ? 'bg-amber-100 text-amber-800 border border-amber-200' : isCreativeChallenge ? 'bg-cyan-100 text-cyan-800 border border-cyan-200' : 'bg-slate-100 text-slate-600'
                                  }`}>
                                    {lesson.isPractice ? 'practice' : lesson.type}
                                  </span>
                                  <input
                                    value={lesson.title}
                                    readOnly={isInstructor}
                                    onChange={e => {
                                      const updated = [...editingCourse.modules];
                                      updated[mIdx].lessons[lIdx].title = e.target.value;
                                      setEditingCourse({ ...editingCourse, modules: updated });
                                    }}
                                    className={`text-xs font-bold text-slate-800 flex-1 outline-none border-b border-transparent ${isInstructor ? 'cursor-default' : 'focus:border-bitwise-500'}`}
                                    placeholder="Lesson title"
                                  />
                                  <input
                                    value={lesson.duration}
                                    readOnly={isInstructor}
                                    onChange={e => {
                                      const updated = [...editingCourse.modules];
                                      updated[mIdx].lessons[lIdx].duration = e.target.value;
                                      setEditingCourse({ ...editingCourse, modules: updated });
                                    }}
                                    className={`text-[11px] text-slate-500 w-16 text-right outline-none ${isInstructor ? 'cursor-default' : ''}`}
                                    placeholder="15 min"
                                  />
                                  {!isInstructor && (
                                    <button
                                      onClick={() => {
                                        const updated = [...editingCourse.modules];
                                        updated[mIdx].lessons = mod.lessons.filter((_, i) => i !== lIdx);
                                        setEditingCourse({ ...editingCourse, modules: updated });
                                      }}
                                      className="text-slate-400 hover:text-red-500 text-xs cursor-pointer"
                                      title="Delete Lesson"
                                    >
                                      <i className="fa-solid fa-trash"></i>
                                    </button>
                                  )}
                                </div>

                                <label className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                                  <span className="font-semibold">Lesson deadline</span>
                                  <input
                                    type="date"
                                    disabled={isInstructor}
                                    value={lesson.deadlineDate || ''}
                                    onChange={e => {
                                      const updated = [...editingCourse.modules];
                                      const updatedLesson = { ...lesson };
                                      if (e.target.value) {
                                        updatedLesson.deadlineDate = e.target.value;
                                        updatedLesson.deadlineTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
                                      } else {
                                        delete updatedLesson.deadlineDate;
                                        delete updatedLesson.deadlineTimeZone;
                                      }
                                      updated[mIdx] = {
                                        ...updated[mIdx],
                                        lessons: updated[mIdx].lessons.map((item, index) => index === lIdx ? updatedLesson : item)
                                      };
                                      setEditingCourse({ ...editingCourse, modules: updated });
                                    }}
                                    className="text-xs border border-slate-300 rounded px-1.5 py-1 disabled:bg-slate-100"
                                  />
                                  <span>
                                    Expires at end of this date in the admin’s local time zone. Once any lesson in this unit has a deadline, lessons without one stay locked until scheduled.
                                  </span>
                                </label>

                                <textarea
                                  value={lesson.content || ''}
                                  readOnly={isInstructor}
                                  onChange={e => {
                                    const updated = [...editingCourse.modules];
                                    updated[mIdx].lessons[lIdx].content = e.target.value;
                                    setEditingCourse({ ...editingCourse, modules: updated });
                                  }}
                                  className={`w-full text-xs p-2 border border-slate-200 rounded font-mono h-14 ${isInstructor ? 'bg-slate-50 text-slate-700 cursor-default' : 'bg-white'}`}
                                  placeholder="Lesson HTML or challenge description..."
                                />

                                {isCreativeChallenge && (
                                  <div className="p-3 rounded-lg border border-cyan-200 bg-cyan-50/60 space-y-2">
                                    <div className="text-[11px] font-bold text-cyan-900">{lesson.type === 'mcq' ? 'MCQ' : lesson.type === 'flowchart' ? 'Flowchart' : lesson.type === 'algorithm' ? 'Algorithm writing' : 'Pseudo-code'} challenge settings</div>
                                    <input
                                      value={lesson.challenge?.prompt || ''}
                                      readOnly={isInstructor}
                                      onChange={e => {
                                        const updated = [...editingCourse.modules];
                                        updated[mIdx].lessons[lIdx].challenge = { ...(lesson.challenge || {}), prompt: e.target.value };
                                        setEditingCourse({ ...editingCourse, modules: updated });
                                      }}
                                      className="w-full text-xs p-2 border border-cyan-200 rounded bg-white"
                                      placeholder="Task instruction shown to the student"
                                    />
                                    <div className="flex items-center gap-2">
                                      <label className="text-[11px] text-cyan-900 font-semibold">
                                        {lesson.type === 'mcq'
                                          ? lesson.challenge?.mcqMode === 'test' ? 'Max XP' : 'Points (not awarded)'
                                          : 'Points'}
                                      </label>
                                      <input
                                        type="number"
                                        min={1}
                                        value={lesson.challenge?.points || 10}
                                        readOnly={isInstructor}
                                        onChange={e => {
                                          const updated = [...editingCourse.modules];
                                          updated[mIdx].lessons[lIdx].challenge = { ...(lesson.challenge || {}), points: Number(e.target.value || 10) };
                                          setEditingCourse({ ...editingCourse, modules: updated });
                                        }}
                                        className="w-20 text-xs p-2 border border-cyan-200 rounded bg-white"
                                      />
                                    </div>
                                    {lesson.type === 'mcq' && (
                                      <div className="space-y-3 pt-2">
                                        <label className="flex items-center gap-2 text-[11px] font-semibold text-violet-900">
                                          Mode
                                          <select
                                            value={lesson.challenge?.mcqMode || 'practice'}
                                            disabled={isInstructor}
                                            onChange={e => {
                                              const updated = [...editingCourse.modules];
                                              updated[mIdx].lessons[lIdx].challenge = {
                                                ...(updated[mIdx].lessons[lIdx].challenge || {}),
                                                mcqMode: e.target.value === 'test' ? 'test' : 'practice'
                                              };
                                              setEditingCourse({ ...editingCourse, modules: updated });
                                            }}
                                            className="rounded border border-violet-200 bg-white px-2 py-1 text-xs"
                                          >
                                            <option value="practice">Practice (unscored)</option>
                                            <option value="test">Test (scored)</option>
                                          </select>
                                        </label>
                                          {!isInstructor && (
                                            <div className="rounded-lg border border-violet-200 bg-white p-3 space-y-2">
                                              <div>
                                                <div className="text-[11px] font-bold text-violet-900">Import questions from text</div>
                                                <p className="text-[10px] text-slate-500 mt-0.5">
                                                  Use numbered questions, A) options, Answer: B), and Solution: or Explanation: sections. Imported questions are added to the existing list.
                                                </p>
                                              </div>
                                              <textarea
                                                value={mcqImportText}
                                                onChange={e => {
                                                  setMcqImportText(e.target.value);
                                                  setMcqImportMessage(null);
                                                }}
                                                rows={6}
                                                className="w-full rounded border border-slate-200 p-2 text-xs font-mono"
                                                placeholder={'### 1. Question text\nA) Option one\nB) Option two\nC) Option three\nD) Option four\n\nAnswer: B) Option two\n\nSolution:\nExplain how to solve it.'}
                                              />
                                              <div className="flex items-center justify-between gap-3">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const parsed = parseMCQImportText(mcqImportText);
                                                    if (parsed.errors.length) {
                                                      const details = parsed.errors.slice(0, 4).join(' ');
                                                      setMcqImportMessage({
                                                        lessonId: lesson.id,
                                                        type: 'error',
                                                        text: `${details}${parsed.errors.length > 4 ? ` And ${parsed.errors.length - 4} more issue(s).` : ''} No questions were imported.`
                                                      });
                                                      return;
                                                    }

                                                    const importedQuestions = parsed.questions.map(question => {
                                                      const options = question.options.map(text => ({ id: `o-${generateId()}`, text }));
                                                      return {
                                                        id: `q-${generateId()}`,
                                                        question: question.question,
                                                        options,
                                                        correctOptionId: options[question.correctOptionIndex].id,
                                                        explanation: question.explanation
                                                      };
                                                    });
                                                    const updated = [...editingCourse.modules];
                                                    const challenge = updated[mIdx].lessons[lIdx].challenge || {};
                                                    updated[mIdx].lessons[lIdx].challenge = {
                                                      ...challenge,
                                                      mcqQuestions: [...(challenge.mcqQuestions || []), ...importedQuestions]
                                                    };
                                                    setEditingCourse({ ...editingCourse, modules: updated });
                                                    setMcqImportText('');
                                                    setMcqImportMessage({
                                                      lessonId: lesson.id,
                                                      type: 'success',
                                                      text: `Imported ${importedQuestions.length} question${importedQuestions.length === 1 ? '' : 's'}.`
                                                    });
                                                  }}
                                                  className="rounded-lg bg-violet-600 px-3 py-2 text-[11px] font-bold text-white hover:bg-violet-700"
                                                >
                                                  Import MCQs
                                                </button>
                                                {mcqImportMessage?.lessonId === lesson.id && (
                                                  <p className={`text-[10px] ${mcqImportMessage.type === 'error' ? 'text-rose-700' : 'text-emerald-700'}`} role={mcqImportMessage.type === 'error' ? 'alert' : 'status'}>
                                                    {mcqImportMessage.text}
                                                  </p>
                                                )}
                                              </div>
                                            </div>
                                          )}
                                        {(lesson.challenge?.mcqQuestions || []).map((question, questionIndex) => (
                                          <div key={question.id} className="rounded-lg border border-violet-200 bg-white p-3 space-y-2">
                                            <div className="flex items-center justify-between">
                                              <span className="text-[11px] font-black text-violet-800">Question {questionIndex + 1}</span>
                                              {!isInstructor && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const updated = [...editingCourse.modules];
                                                    const questions = (updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])
                                                      .filter(item => item.id !== question.id);
                                                    updated[mIdx].lessons[lIdx].challenge = {
                                                      ...(updated[mIdx].lessons[lIdx].challenge || {}),
                                                      mcqQuestions: questions
                                                    };
                                                    setEditingCourse({ ...editingCourse, modules: updated });
                                                  }}
                                                  className="text-[10px] font-bold text-rose-600 hover:text-rose-800"
                                                >
                                                  Remove
                                                </button>
                                              )}
                                            </div>
                                            <input
                                              value={question.question}
                                              readOnly={isInstructor}
                                              onChange={e => {
                                                const updated = [...editingCourse.modules];
                                                const questions = [...(updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])];
                                                questions[questionIndex] = { ...questions[questionIndex], question: e.target.value };
                                                updated[mIdx].lessons[lIdx].challenge = { ...(updated[mIdx].lessons[lIdx].challenge || {}), mcqQuestions: questions };
                                                setEditingCourse({ ...editingCourse, modules: updated });
                                              }}
                                              className="w-full rounded border border-slate-200 p-2 text-xs"
                                              placeholder="Question text"
                                            />
                                            <div className="space-y-1.5">
                                              {question.options.map((option, optionIndex) => (
                                                <div key={option.id} className="flex items-center gap-2">
                                                  <input
                                                    type="radio"
                                                    name={`${lesson.id}-${question.id}`}
                                                    checked={question.correctOptionId === option.id}
                                                    disabled={isInstructor}
                                                    onChange={() => {
                                                      const updated = [...editingCourse.modules];
                                                      const questions = [...(updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])];
                                                      questions[questionIndex] = { ...questions[questionIndex], correctOptionId: option.id };
                                                      updated[mIdx].lessons[lIdx].challenge = { ...(updated[mIdx].lessons[lIdx].challenge || {}), mcqQuestions: questions };
                                                      setEditingCourse({ ...editingCourse, modules: updated });
                                                    }}
                                                  />
                                                  <span className="w-5 text-[10px] font-black text-slate-400">{String.fromCharCode(65 + optionIndex)}</span>
                                                  <input
                                                    value={option.text}
                                                    readOnly={isInstructor}
                                                    onChange={e => {
                                                      const updated = [...editingCourse.modules];
                                                      const questions = [...(updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])];
                                                      const options = [...questions[questionIndex].options];
                                                      options[optionIndex] = { ...options[optionIndex], text: e.target.value };
                                                      questions[questionIndex] = { ...questions[questionIndex], options };
                                                      updated[mIdx].lessons[lIdx].challenge = { ...(updated[mIdx].lessons[lIdx].challenge || {}), mcqQuestions: questions };
                                                      setEditingCourse({ ...editingCourse, modules: updated });
                                                    }}
                                                    className="flex-1 rounded border border-slate-200 p-2 text-xs"
                                                    placeholder={`Option ${String.fromCharCode(65 + optionIndex)}`}
                                                  />
                                                </div>
                                              ))}
                                            </div>
                                            <textarea
                                              value={question.explanation}
                                              readOnly={isInstructor}
                                              onChange={e => {
                                                const updated = [...editingCourse.modules];
                                                const questions = [...(updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])];
                                                questions[questionIndex] = { ...questions[questionIndex], explanation: e.target.value };
                                                updated[mIdx].lessons[lIdx].challenge = { ...(updated[mIdx].lessons[lIdx].challenge || {}), mcqQuestions: questions };
                                                setEditingCourse({ ...editingCourse, modules: updated });
                                              }}
                                              className="w-full rounded border border-slate-200 p-2 text-xs"
                                              placeholder="Explanation shown after an answer is chosen"
                                              rows={2}
                                            />
                                          </div>
                                        ))}
                                        {!isInstructor && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const updated = [...editingCourse.modules];
                                              const questions = [...(updated[mIdx].lessons[lIdx].challenge?.mcqQuestions || [])];
                                              const questionId = `q-${generateId()}`;
                                              const optionId = `o-${generateId()}`;
                                              questions.push({
                                                id: questionId,
                                                question: 'New question',
                                                options: [
                                                  { id: optionId, text: 'Option A' },
                                                  { id: `o-${generateId()}`, text: 'Option B' },
                                                  { id: `o-${generateId()}`, text: 'Option C' }
                                                ],
                                                correctOptionId: optionId,
                                                explanation: 'Explain why this is the correct answer.'
                                              });
                                              updated[mIdx].lessons[lIdx].challenge = { ...(updated[mIdx].lessons[lIdx].challenge || {}), mcqQuestions: questions };
                                              setEditingCourse({ ...editingCourse, modules: updated });
                                            }}
                                            className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-[11px] font-bold text-violet-700"
                                          >
                                            <i className="fa-solid fa-plus mr-1"></i>Add Question
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* Dedicated Problem & Test Case Manager Button for Problem Lessons */}
                                {isProblem && (
                                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-amber-100 bg-white/70 p-2 rounded-lg">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span className="font-bold text-slate-700 flex items-center gap-1">
                                        <i className="fa-solid fa-flask text-amber-500"></i> {tcCount} Test Cases
                                      </span>
                                      <span className="text-slate-400">|</span>
                                      <span className="text-emerald-700 font-semibold">{sampleCount} Sample</span>
                                      <span className="text-amber-700 font-semibold">{hiddenCount} Hidden</span>
                                      <span className="text-slate-400">|</span>
                                      <span className="text-slate-500">{lesson.problem?.difficulty || 'Easy'} • {lesson.problem?.points || 50} XP</span>
                                    </div>

                                    <button
                                      onClick={() => {
                                        setProblemModalState({
                                          isOpen: true,
                                          lesson,
                                          moduleIndex: mIdx,
                                          lessonIndex: lIdx,
                                          courseTitle: editingCourse.title,
                                          moduleTitle: mod.title
                                        });
                                      }}
                                      className={`px-3 py-1 ${isInstructor ? 'bg-blue-600 hover:bg-blue-700' : 'bg-amber-600 hover:bg-amber-700'} text-white text-[11px] font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer`}
                                    >
                                      <i className={`fa-solid ${isInstructor ? 'fa-eye' : 'fa-sliders'}`}></i>
                                      <span>{isInstructor ? 'Inspect Test Cases & Runner' : 'Open Test Case Studio & Runner'}</span>
                                    </button>
                                  </div>
                                )}
                                </div>
                              </React.Fragment>
                            );
                          })}

                          {!isInstructor && (
                            <div className="flex gap-2 pt-2">
                              <button
                                onClick={() => {
                                  const newLesson: Lesson = {
                                    id: `les-${generateId()}`,
                                    title: 'New Conceptual Guide',
                                    duration: '15 min',
                                    type: 'article',
                                    content: '<h3>Overview</h3><p>Explanation goes here.</p>'
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newLesson);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-bitwise-600 font-bold hover:underline cursor-pointer"
                              >
                                + Add Reading Lesson
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const newProblem: Lesson = {
                                    id: `prob-${generateId()}`,
                                    title: 'Practice: New Topic Problem',
                                    duration: '25 min',
                                    type: 'problem',
                                    isPractice: true,
                                    content: '<h3>Problem Description</h3><p>Given an input, print output.</p>',
                                    problem: {
                                      difficulty: 'Easy',
                                      points: 50,
                                      testCases: [
                                        {
                                          id: `tc-1`,
                                          input: '5',
                                          expectedOutput: '10',
                                          explanation: 'Sample Case'
                                        }
                                      ],
                                      starterTemplates: {
                                        javascript: `const fs = require('fs');
function solve() {
  const input = fs.readFileSync(0, 'utf-8').trim();
  console.log(input * 2);
}
solve();`,
                                        python: `import sys
def solve():
    n = int(sys.stdin.read().strip())
    print(n * 2)
solve()`
                                      }
                                    }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newProblem);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-amber-600 font-bold hover:underline cursor-pointer"
                              >
                                + Add Practice Problem
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const newProblem: Lesson = {
                                    id: `prob-${generateId()}`,
                                    title: 'Challenge: New Coding Problem',
                                    duration: '25 min',
                                    type: 'problem',
                                    content: '<h3>Problem Description</h3><p>Given an input, print output.</p>',
                                    problem: {
                                      difficulty: 'Easy',
                                      points: 50,
                                      testCases: [{ id: `tc-${generateId()}`, input: '5', expectedOutput: '10', explanation: 'Sample Case' }],
                                      starterTemplates: {
                                        javascript: 'const input = require("fs").readFileSync(0, "utf-8").trim();\nconsole.log(Number(input) * 2);',
                                        python: 'n = int(input())\nprint(n * 2)'
                                      }
                                    }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newProblem);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-purple-700 font-bold hover:underline cursor-pointer"
                              >
                                + Add Graded Challenge
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const newLesson: Lesson = {
                                    id: `pseudo-${generateId()}`,
                                    title: 'Write Pseudo-code: New Task',
                                    duration: '20 min',
                                    type: 'pseudocode',
                                    content: '<h3>Pseudo-code Task</h3><p>Describe the algorithm clearly using structured pseudo-code.</p>',
                                    challenge: { prompt: 'Write the algorithm step by step.', points: 10, expectedElements: [] }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newLesson);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-cyan-700 font-bold hover:underline cursor-pointer"
                              >
                                + Add Pseudo-code Task
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const newLesson: Lesson = {
                                    id: `algorithm-${generateId()}`,
                                    title: 'Write Algorithm: New Task',
                                    duration: '20 min',
                                    type: 'algorithm',
                                    content: '<h3>Algorithm Writing Task</h3><p>Write the solution as ordered, unambiguous steps before implementing it in Python.</p>',
                                    challenge: { prompt: 'Describe the input, processing steps, decisions, repetition, and output clearly.', points: 10, expectedElements: ['Start', 'Input', 'Ordered processing steps', 'Decision or repetition where required', 'Output', 'End'] }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newLesson);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-cyan-700 font-bold hover:underline cursor-pointer"
                              >
                                + Add Algorithm Task
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const newLesson: Lesson = {
                                    id: `flow-${generateId()}`,
                                    title: 'Create Flowchart: New Task',
                                    duration: '30 min',
                                    type: 'flowchart',
                                    content: '<h3>Flowchart Task</h3><p>Build the solution flow from start to end using ordered nodes.</p>',
                                    challenge: { prompt: 'Create a clear flowchart for this problem.', points: 15, requiredNodes: [] }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newLesson);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-cyan-700 font-bold hover:underline cursor-pointer"
                              >
                                + Add Flowchart Task
                              </button>
                              <span className="text-slate-300">|</span>
                              <button
                                onClick={() => {
                                  const questionId = `q-${generateId()}`;
                                  const optionAId = `o-a-${generateId()}`;
                                  const newLesson: Lesson = {
                                    id: `mcq-${generateId()}`,
                                    title: 'MCQ Challenge: New Task',
                                    duration: '15 min',
                                    type: 'mcq',
                                    content: '<h3>Multiple Choice Challenge</h3><p>Choose the best answer for each question.</p>',
                                    challenge: {
                                      prompt: 'Answer every question. The correct answer and explanation appear immediately.',
                                      points: 10,
                                      mcqMode: 'practice',
                                      mcqQuestions: [{
                                        id: questionId,
                                        question: 'New question',
                                        options: [
                                          { id: optionAId, text: 'Option A' },
                                          { id: `o-${generateId()}`, text: 'Option B' },
                                          { id: `o-${generateId()}`, text: 'Option C' }
                                        ],
                                        correctOptionId: optionAId,
                                        explanation: 'Explain why this is the correct answer.'
                                      }]
                                    }
                                  };
                                  const updated = [...editingCourse.modules];
                                  updated[mIdx].lessons.push(newLesson);
                                  setEditingCourse({ ...editingCourse, modules: updated });
                                }}
                                className="text-[11px] text-violet-700 font-bold hover:underline cursor-pointer"
                              >
                                + Add MCQ Challenge
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )})}
                  </div>
                </div>
              </div>
            ) : (
              /* COURSE LIST TABLE */
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="p-4 bg-slate-50/50 border-b border-slate-200 flex justify-between items-center">
                  <div>
                    <h2 className="text-base font-bold text-slate-800">
                      {isInstructor ? 'My Assigned Teaching Tracks' : 'Available Courses & Tracks'}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {isInstructor
                        ? 'Inspect problem statements, unit tests, and syllabus specifications for courses assigned to you.'
                        : 'Edit existing curricula, assign instructors, or publish new interactive problem sets.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {onRefreshCourses && (
                      <button
                        onClick={onRefreshCourses}
                        className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg shadow-2xs flex items-center gap-1.5 cursor-pointer"
                        title="Reload courses from database"
                      >
                        <i className="fa-solid fa-arrows-rotate text-[11px]"></i>
                        <span>Refresh</span>
                      </button>
                    )}
                    {!isInstructor && (
                      <>
                        <label className="bg-white border border-cyan-300 hover:bg-cyan-50 text-cyan-700 text-xs font-bold px-4 py-2 rounded-lg shadow-sm flex items-center gap-1.5 cursor-pointer">
                          <i className="fa-solid fa-file-arrow-up"></i> Import Course JSON
                          <input type="file" accept="application/json,.json" onChange={handleCourseJsonImport} className="hidden" />
                        </label>
                        <button
                          onClick={handleCreateCourse}
                          className="bg-bitwise-600 hover:bg-bitwise-700 text-white text-xs font-bold px-4 py-2 rounded-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
                        >
                          <i className="fa-solid fa-plus"></i> Create Course
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {courseImportError && (
                  <div className="mx-4 mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
                    <i className="fa-solid fa-circle-exclamation mt-0.5"></i>
                    <span>{courseImportError}</span>
                    <button type="button" onClick={() => setCourseImportError(null)} className="ml-auto text-rose-500 hover:text-rose-700" title="Dismiss error"><i className="fa-solid fa-xmark"></i></button>
                  </div>
                )}

                {courseImportPreview && (
                  <div className="mx-4 mt-4 p-4 rounded-xl bg-cyan-50 border border-cyan-200">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <i className="fa-solid fa-file-circle-check text-cyan-700"></i>
                          <h3 className="text-sm font-bold text-cyan-950">Ready to publish course JSON</h3>
                        </div>
                        <p className="text-xs text-cyan-900 mt-1">
                          <strong>{courseImportPreview.title}</strong> · {courseImportPreview.modules.length} modules · {courseImportPreview.modules.reduce((total, module) => total + module.lessons.length, 0)} lessons · {courseImportPreview.modules.reduce((total, module) => total + module.lessons.filter(lesson => lesson.type === 'problem').length, 0)} coding challenges
                        </p>
                        <p className="text-[11px] text-cyan-800 mt-1">Existing instructor assignments and coding-test schedules are preserved when the JSON does not provide them.</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button type="button" onClick={() => setCourseImportPreview(null)} className="px-3 py-2 border border-cyan-300 text-cyan-800 bg-white rounded-lg text-xs font-bold cursor-pointer">Cancel</button>
                        <button type="button" onClick={publishCourseJsonImport} disabled={isPublishingCourseImport} className="px-4 py-2 bg-cyan-700 hover:bg-cyan-800 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
                          {isPublishingCourseImport ? <i className="fa-solid fa-spinner fa-spin"></i> : <i className="fa-solid fa-cloud-arrow-up"></i>}
                          Publish to Firebase
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase tracking-wider">
                      <tr>
                        <th className="p-4">Course Title</th>
                        <th className="p-4">Level</th>
                        <th className="p-4">Mode</th>
                        <th className="p-4">Assigned Instructor</th>
                        <th className="p-4">Modules / Lessons</th>
                        <th className="p-4">Tags</th>
                        <th className="p-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {visibleCourses.map(course => {
                        const totalLessons = course.modules.reduce((acc, m) => acc + m.lessons.length, 0);
                        const totalChallenges = course.modules.reduce(
                          (acc, module) => acc + getModuleCurriculumCounts(module).challenges,
                          0
                        );

                        return (
                          <tr key={course.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-4 font-bold text-slate-900">
                              <div className="flex items-center gap-3">
                                <img
                                  src={course.thumbnail}
                                  alt=""
                                  className="w-10 h-10 rounded-lg object-cover border border-slate-200"
                                />
                                <div>
                                  <div className="font-bold text-slate-900">{course.title}</div>
                                  <div className="text-xs text-slate-400 font-normal line-clamp-1 max-w-sm">
                                    {course.description}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="p-4">
                              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                                course.level === 'Beginner' ? 'bg-green-100 text-green-700' :
                                course.level === 'Intermediate' ? 'bg-blue-100 text-blue-700' :
                                'bg-purple-100 text-purple-700'
                              }`}>
                                {course.level}
                              </span>
                            </td>
                            <td className="p-4">
                              {course.isLive ? (
                                <span className="text-red-600 font-bold text-xs border border-red-200 bg-red-50 px-2 py-0.5 rounded">
                                  LIVE
                                </span>
                              ) : (
                                <span className="text-slate-500 text-xs">Self-Paced</span>
                              )}
                            </td>
                            <td className="p-4">
                              {(course.assignedInstructors?.length ? course.assignedInstructors.map(i => i.name || i.email.split('@')[0]).join(', ') : '') ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {course.assignedInstructors?.map((inst, idx) => (
                                    <span key={idx} className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-800 border border-blue-200 rounded-lg text-xs font-semibold">
                                      <i className="fa-solid fa-chalkboard-user text-blue-600 text-[10px]"></i>
                                      <span className="max-w-[120px] truncate" title={inst.email}>{inst.name || inst.email.split('@')[0]}</span>
                                    </span>
                                  ))}
                                  {!isInstructor && (
                                    <button
                                      onClick={() => setAssignModalCourse(course)}
                                      className="p-1 text-slate-400 hover:text-blue-600 rounded transition-colors cursor-pointer"
                                      title="Add another instructor"
                                    >
                                      <i className="fa-solid fa-plus text-[10px]"></i>
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div>
                                  {!isInstructor ? (
                                    <button
                                      onClick={() => setAssignModalCourse(course)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-dashed border-slate-300 hover:border-blue-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                      <i className="fa-solid fa-user-plus text-[10px]"></i>
                                      <span>Assign</span>
                                    </button>
                                  ) : (
                                    <span className="text-slate-400 text-xs italic">Unassigned</span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="p-4 text-xs text-slate-600">
                              <div><strong>{course.modules.length}</strong> modules, <strong>{totalLessons}</strong> lessons</div>
                              {totalChallenges > 0 && (
                                <div className="text-amber-600 font-medium">⚡ {totalChallenges} challenges</div>
                              )}
                              <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                                {course.modules.map(module => {
                                  const counts = getModuleCurriculumCounts(module);
                                  return (
                                    <div key={module.id} className="truncate" title={module.title}>
                                      {module.title}: {counts.lessons} lessons · {counts.challenges} challenges
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="p-4">
                              <div className="flex flex-wrap gap-1">
                                {course.tags.slice(0, 3).map((tag, i) => (
                                  <span key={i} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded font-mono">
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="p-4 text-right">
                              {isInstructor ? (
                                <button
                                  onClick={() => handleEditCourse(course)}
                                  className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-lg shadow-2xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                  title="Inspect curriculum specifications & test cases (Read-Only)"
                                >
                                  <i className="fa-solid fa-eye text-[11px]"></i>
                                  <span>Inspect Lessons</span>
                                </button>
                              ) : (
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => handleEditCourse(course)}
                                    className="p-1.5 text-slate-400 hover:text-bitwise-600 hover:bg-bitwise-50 rounded cursor-pointer"
                                    title="Edit Course"
                                  >
                                    <i className="fa-solid fa-pen-to-square"></i>
                                  </button>
                                  <button
                                    onClick={() => handleDeleteCourse(course.id)}
                                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                    title="Delete Course"
                                  >
                                    <i className="fa-solid fa-trash"></i>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}

                      {visibleCourses.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-12 text-center">
                            <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center text-xl mx-auto mb-3">
                              <i className="fa-solid fa-chalkboard-user"></i>
                            </div>
                            <h3 className="text-base font-bold text-slate-800 mb-1">No Courses Assigned Yet</h3>
                            <p className="text-xs text-slate-500 max-w-sm mx-auto">
                              Your administrator has not yet assigned any course tracks to your instructor account. Once assigned, you will see the course curriculum and student progress here.
                            </p>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* All Tab Content */}
        <div className="tabs-content">
          {/* TAB: INSTRUCTORS & ASSIGNMENTS (ADMIN ONLY) */}
          {activeTab === 'instructors' && !isInstructor && (
            <AdminInstructorManager
              courses={courses}
              onUpdateCourses={onUpdateCourses}
            />
          )}

          {/* TAB: INSTRUCTOR PROGRESS (ADMIN ONLY) */}
          {activeTab === 'instructor-progress' && !isInstructor && (
            <div className="space-y-6">
              <div className="p-4 bg-violet-50 border border-violet-200 rounded-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-violet-950 flex items-center gap-2">
                    <i className="fa-solid fa-chart-line text-violet-600"></i>
                    Instructor Progress
                  </h2>
                  <p className="text-xs text-violet-800 mt-1">
                    Review course completion, coding activity, creative challenge submissions, and proctoring activity for every instructor.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => exportInstructorProgressToExcel(instructorProgress)}
                  disabled={instructorProgress.length === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <i className="fa-solid fa-file-excel"></i>
                  Export Excel
                </button>
              </div>

              {instructorProgress.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                  No instructor progress records found.
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {instructorProgress.map(instructor => (
                    <div key={instructor.uid} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                      <div className="flex items-start justify-between gap-3 mb-4">
                        <div>
                          <h3 className="font-bold text-slate-900">{instructor.displayName}</h3>
                          <p className="text-xs text-slate-500">{instructor.email}</p>
                        </div>
                        <span className="px-2 py-1 rounded-full bg-violet-100 text-violet-700 border border-violet-200 text-[10px] font-bold uppercase">
                          Instructor
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                          <div className="text-[10px] text-slate-500">Lessons</div>
                          <div className="text-lg font-black text-slate-900">{instructor.completedLessonsCount}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                          <div className="text-[10px] text-slate-500">Code</div>
                          <div className="text-lg font-black text-slate-900">{instructor.submissionsCount}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                          <div className="text-[10px] text-slate-500">Creative</div>
                          <div className="text-lg font-black text-slate-900">{instructor.creativeSubmissions?.length || 0}</div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                          <div className="text-[10px] text-slate-500">Tab switches</div>
                          <div className="text-lg font-black text-slate-900">{instructor.tabSwitchCount || 0}</div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {instructor.enrolledCourses
                          .filter(courseProgress => courseProgress.isEnrolled)
                          .map(courseProgress => (
                            <div key={courseProgress.courseId} className="rounded-lg border border-slate-200 p-3">
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="text-xs font-bold text-slate-800 truncate">{courseProgress.courseTitle}</span>
                                <span className="text-xs font-bold text-violet-700">{courseProgress.progressPercentage}%</span>
                              </div>
                              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                <div className="h-full bg-violet-500 rounded-full" style={{ width: `${courseProgress.progressPercentage}%` }} />
                              </div>
                              <div className="mt-1 text-[10px] text-slate-500">
                                {courseProgress.completedLessons} of {courseProgress.totalLessons} lessons · {courseProgress.problemsSolved} challenges
                              </div>
                            </div>
                          ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => openStudentDetails(instructor)}
                        className="mt-4 w-full px-3 py-2 rounded-lg bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 text-xs font-bold"
                      >
                        View Detailed Progress
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DETAILED STUDENT PROGRESS TRACKER */}
          {activeTab === 'students' && (
            <div className="space-y-6">
              {/* Instructor Scoping Notice & Quick Filter Banner */}
              {isInstructor && (
                <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-base shrink-0">
                      <i className="fa-solid fa-chalkboard-user"></i>
                    </div>
                    <div>
                      <h3 className="font-bold text-sm text-slate-900">
                        Tracking Student Progress for Your Assigned Course(s)
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Showing only students assigned to you. Course ownership: <strong className="text-blue-900 font-semibold">{visibleCourses.map(c => c.title).join(', ') || 'No assigned tracks'}</strong>
                      </p>
                    </div>
                  </div>

                  {visibleCourses.length > 1 && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-600 whitespace-nowrap">Filter Course:</span>
                      <select
                        value={selectedCourseFilter}
                        onChange={e => {
                          setSelectedCourseFilter(e.target.value);
                          setSelectedModuleFilter('ALL');
                        }}
                        className="px-3 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                      >
                        <option value="ALL">All Assigned Courses</option>
                        {visibleCourses.map(c => (
                          <option key={c.id} value={c.id}>{c.title}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
              {/* Seed Students Upload Panel (Admin Only) */}
              {!isInstructor && (
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                  <button
                    onClick={() => setShowSeedPanel(!showSeedPanel)}
                    className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-sm">
                        <i className="fa-solid fa-file-import"></i>
                      </div>
                      <div className="text-left">
                        <h3 className="font-bold text-sm text-slate-900">Seed Students from CSV / Excel</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Bulk-import student records (name, reg_no, email, password, dob, section, dept) into Firestore
                        </p>
                      </div>
                    </div>
                    <i className={`fa-solid fa-chevron-${showSeedPanel ? 'up' : 'down'} text-slate-400`}></i>
                  </button>

                  {showSeedPanel && (
                    <div className="px-5 pb-5 space-y-4 border-t border-slate-100 pt-4">
                      {/* File Input */}
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg cursor-pointer transition-colors shadow-sm">
                          <i className="fa-solid fa-upload"></i> Choose CSV / TSV File
                          <input
                            id="seed-file-input"
                            type="file"
                            accept=".csv,.tsv,.txt,.xls"
                            onChange={handleSeedFileUpload}
                            className="hidden"
                          />
                        </label>
                        {seedPreviewRows.length > 0 && (
                          <button
                            onClick={handleClearSeed}
                            className="px-3 py-1.5 border border-slate-300 hover:bg-slate-50 text-xs font-bold rounded-lg text-slate-600 cursor-pointer transition-colors"
                          >
                            <i className="fa-solid fa-xmark mr-1"></i> Clear
                          </button>
                        )}
                        <span className="text-[11px] text-slate-400">
                          Expected headers: <code className="bg-slate-100 px-1 py-0.5 rounded text-slate-600">name, reg_no, email, password, dob, section, dept, year</code>
                        </span>
                      </div>

                      {/* Parse Errors */}
                      {seedErrors.length > 0 && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1">
                          <div className="font-bold flex items-center gap-1.5">
                            <i className="fa-solid fa-triangle-exclamation text-amber-500"></i>
                            {seedErrors.length} warning{seedErrors.length > 1 ? 's' : ''} found:
                          </div>
                          <ul className="list-disc list-inside space-y-0.5 max-h-28 overflow-y-auto">
                            {seedErrors.map((err, i) => <li key={i}>{err}</li>)}
                          </ul>
                        </div>
                      )}

                      {/* Preview Table */}
                      {seedPreviewRows.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-700">
                              <i className="fa-solid fa-table-list text-indigo-500 mr-1.5"></i>
                              Preview: {seedPreviewRows.length} student record{seedPreviewRows.length > 1 ? 's' : ''} parsed
                            </span>
                          </div>
                          <div className="overflow-x-auto border border-slate-200 rounded-xl">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                                <tr>
                                  <th className="p-2.5">#</th>
                                  <th className="p-2.5">Name</th>
                                  <th className="p-2.5">Reg No</th>
                                  <th className="p-2.5">Email</th>
                                  <th className="p-2.5">Password</th>
                                  <th className="p-2.5">DOB</th>
                                  <th className="p-2.5">Section</th>
                                  <th className="p-2.5">Dept</th>
                                  <th className="p-2.5">Year</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {seedPreviewRows.slice(0, 10).map((row, i) => (
                                  <tr key={i} className="hover:bg-slate-50/60">
                                    <td className="p-2.5 text-slate-400 font-mono">{i + 1}</td>
                                    <td className="p-2.5 font-semibold text-slate-800">{row.name || <span className="text-red-400 italic">missing</span>}</td>
                                    <td className="p-2.5 font-mono text-slate-700">{row.regNo || <span className="text-red-400 italic">missing</span>}</td>
                                    <td className="p-2.5 text-slate-600">{row.email || <span className="text-red-400 italic">missing</span>}</td>
                                    <td className="p-2.5 font-mono text-slate-600">{row.password || <span className="text-slate-400">—</span>}</td>
                                    <td className="p-2.5 text-slate-500">{row.dob || '—'}</td>
                                    <td className="p-2.5 text-slate-500">{row.section || '—'}</td>
                                    <td className="p-2.5 text-slate-500">{row.dept || '—'}</td>
                                    <td className="p-2.5 text-slate-500">{row.year || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {seedPreviewRows.length > 10 && (
                              <div className="text-center py-2 text-[11px] text-slate-400 bg-slate-50 border-t border-slate-200">
                                +{seedPreviewRows.length - 10} more rows not shown in preview
                              </div>
                            )}
                          </div>

                          {/* Seed Action Button */}
                          <div className="flex items-center gap-3">
                            <button
                              onClick={handleConfirmSeed}
                              disabled={isSeedingActive || seedPreviewRows.length === 0}
                              className={`px-5 py-2 text-xs font-bold rounded-xl flex items-center gap-2 shadow-sm transition-all cursor-pointer ${
                                isSeedingActive
                                  ? 'bg-indigo-400 text-white cursor-wait'
                                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                              }`}
                            >
                              {isSeedingActive ? (
                                <><i className="fa-solid fa-circle-notch fa-spin"></i> Seeding {seedPreviewRows.length} students...</>
                              ) : (
                                <><i className="fa-solid fa-database"></i> Seed {seedPreviewRows.length} Students to Firestore</>
                              )}
                            </button>
                            <span className="text-[11px] text-slate-400">
                              Default password: student's DOB (or reg_no if DOB not provided)
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Seed Result */}
                      {seedResult && (
                        <div className={`p-3.5 rounded-xl text-xs font-bold flex items-start gap-2 ${
                          seedResult.failed === 0
                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                            : 'bg-amber-50 border border-amber-200 text-amber-800'
                        }`}>
                          <i className={`fa-solid ${seedResult.failed === 0 ? 'fa-circle-check text-emerald-500' : 'fa-triangle-exclamation text-amber-500'} mt-0.5`}></i>
                          <div>
                            <div>
                              {seedResult.success} student{seedResult.success !== 1 ? 's' : ''} seeded successfully
                              {seedResult.failed > 0 && <span className="text-red-600 ml-1">• {seedResult.failed} failed</span>}
                            </div>
                            {seedResult.errors.length > 0 && (
                              <ul className="mt-1.5 font-normal text-[11px] space-y-0.5 max-h-24 overflow-y-auto">
                                {seedResult.errors.map((err, i) => <li key={i} className="text-red-600">• {err}</li>)}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Quick Metrics Header */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-semibold">Total Students</span>
                    <i className="fa-solid fa-users text-bitwise-600"></i>
                  </div>
                  <div className="text-2xl font-black text-slate-900">{students.length}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Enrolled across platform</div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-semibold">Active Solvers</span>
                    <i className="fa-solid fa-code text-emerald-600"></i>
                  </div>
                  <div className="text-2xl font-black text-slate-900">
                    {students.filter(s => s.completedLessonsCount > 0 || s.submissionsCount > 0).length}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Solving challenges</div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-semibold">Total XP Earned</span>
                    <i className="fa-solid fa-bolt text-amber-500"></i>
                  </div>
                  <div className="text-2xl font-black text-amber-600">
                    ⚡ {students.reduce((acc, s) => acc + (s.xp || 0), 0)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Platform gamification</div>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-semibold">Submissions</span>
                    <i className="fa-solid fa-circle-check text-purple-600"></i>
                  </div>
                  <div className="text-2xl font-black text-purple-700">
                    {students.reduce((acc, s) => acc + (s.submissionsCount || 0), 0) || submissions.length}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Judge0 runs evaluated</div>
                </div>

                {/* Card 5: Proctoring & Tab Switches Alert */}
                <div
                  onClick={() => setProctorFilter(proctorFilter === 'SWITCHES' ? 'ALL' : 'SWITCHES')}
                  className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
                    proctorFilter === 'SWITCHES'
                      ? 'bg-amber-50/90 border-amber-300 ring-2 ring-amber-400'
                      : 'bg-white border-slate-200 hover:border-amber-300'
                  }`}
                  title="Click to toggle filter for students with tab switch alerts"
                >
                  <div className="flex items-center justify-between text-slate-500 mb-1">
                    <span className="text-xs font-semibold">Proctor Alerts</span>
                    <i className="fa-solid fa-triangle-exclamation text-amber-500"></i>
                  </div>
                  <div className="text-2xl font-black text-amber-600">
                    {students.filter(s => (s.tabSwitchCount || 0) > 0 || s.proctorStatus === 'FLAGGED' || s.proctorStatus === 'WARNING').length}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Students with switch alerts</div>
                </div>
              </div>

              {/* Students Table with Course Enrollment & Progress */}
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 mb-6">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900">Student Course Progress & Performance</h2>
                      <span className="px-2 py-0.5 bg-bitwise-100 text-bitwise-800 text-xs font-bold rounded-full">
                        {filteredStudents.length} Matching Students
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Student filters define which records are exported. Course and unit selections scope the progress details in the report.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={selectedCourseFilter}
                      onChange={e => {
                        setSelectedCourseFilter(e.target.value);
                        setSelectedModuleFilter('ALL');
                      }}
                      className="px-2.5 py-1.5 border border-bitwise-200 rounded-lg text-xs font-semibold text-slate-700 bg-bitwise-50 outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Limit the report to a course"
                    >
                      <option value="ALL">All Courses</option>
                      {visibleCourses.map(course => (
                        <option key={course.id} value={course.id}>{course.title}</option>
                      ))}
                    </select>

                    <select
                      value={selectedModuleFilter}
                      disabled={!selectedReportCourse}
                      onChange={e => setSelectedModuleFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-violet-200 rounded-lg text-xs font-semibold text-slate-700 bg-violet-50 outline-none focus:border-violet-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                      title={selectedReportCourse ? 'Show lesson progress for a specific unit' : 'Choose a course first to filter by unit'}
                    >
                      <option value="ALL">{selectedReportCourse ? 'All Units' : 'Select course first'}</option>
                      {reportModules.map(module => (
                        <option key={module.id} value={module.id}>{module.title}</option>
                      ))}
                    </select>

                    <div className="relative">
                      <i className="fa-solid fa-magnifying-glass absolute left-3 top-2.5 text-slate-400 text-xs"></i>
                      <input
                        type="text"
                        placeholder="Search by student name or email..."
                        value={studentSearch}
                        onChange={e => setStudentSearch(e.target.value)}
                        className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs outline-none focus:border-bitwise-500 w-52"
                      />
                    </div>

                    <select
                      value={studentDeptFilter}
                      onChange={e => setStudentDeptFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Filter students by department"
                    >
                      <option value="ALL">All Departments</option>
                      {studentFilterOptions.departments.map(dept => (
                        <option key={dept} value={dept}>{dept}</option>
                      ))}
                    </select>

                    <select
                      value={studentSectionFilter}
                      onChange={e => setStudentSectionFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Filter students by section"
                    >
                      <option value="ALL">All Sections</option>
                      {studentFilterOptions.sections.map(section => (
                        <option key={section} value={section}>{section}</option>
                      ))}
                    </select>

                    <select
                      value={studentYearFilter}
                      onChange={e => setStudentYearFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Filter students by year"
                    >
                      <option value="ALL">All Years</option>
                      {studentFilterOptions.years.map(year => (
                        <option key={year} value={year}>{year}</option>
                      ))}
                    </select>

                    {!isInstructor && (
                      <select
                        value={selectedInstructorFilter}
                        onChange={e => setSelectedInstructorFilter(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      >
                        <option value="ALL">All Instructors</option>
                        {instructors.map(inst => (
                          <option key={inst.email} value={inst.uid}>{inst.name}</option>
                        ))}
                      </select>
                    )}

                    {/* Proctor Filter Dropdown */}
                    <select
                      value={proctorFilter}
                      onChange={e => setProctorFilter(e.target.value as any)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                    >
                      <option value="ALL">All Proctor Statuses</option>
                      <option value="SWITCHES">Tab Switches &gt; 0</option>
                      <option value="FLAGGED">🚩 Flagged</option>
                      <option value="WARNING">⚠️ Warnings</option>
                      <option value="EXCUSED">🛡️ Excused</option>
                      <option value="CLEAN">✓ Clean (0 switches)</option>
                    </select>

                    <select
                      value={progressFilter}
                      onChange={e => setProgressFilter(e.target.value as typeof progressFilter)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Filter students by course progress"
                    >
                      <option value="ALL">All Progress</option>
                      <option value="NOT_STARTED">Not Started</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="COMPLETED">Completed</option>
                    </select>

                    <select
                      value={studentSort}
                      onChange={e => setStudentSort(e.target.value as typeof studentSort)}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 bg-white outline-none focus:border-bitwise-500 cursor-pointer"
                      title="Sort student list"
                    >
                      <option value="NAME">Sort: Name</option>
                      <option value="PROGRESS_DESC">Sort: Progress</option>
                      <option value="LAST_ACTIVE">Sort: Recent Activity</option>
                      <option value="ALERTS_DESC">Sort: Proctor Alerts</option>
                    </select>

                    {/* Export to Excel (.xls) Button */}
                    <button
                      onClick={() => {
                        exportStudentsToExcel(filteredStudents, courses, undefined, {
                          courseId: selectedReportCourse?.id,
                          moduleId: selectedReportModule?.id,
                          includeInternalMarks: !isInstructor
                        });
                        setExportSuccessMessage(`Exported ${filteredStudents.length} filtered student records to Excel${selectedReportModule ? ` for ${selectedReportModule.title}` : ''}.`);
                        setTimeout(() => setExportSuccessMessage(null), 4000);
                      }}
                      disabled={filteredStudents.length === 0}
                      title={`Export ${filteredStudents.length} students matching the current filters${selectedReportModule ? `, including lesson-by-lesson progress for ${selectedReportModule.title}` : ''}`}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-file-excel"></i> Export {filteredStudents.length} to Excel
                    </button>

                    {(canViewInternalMarks || (isInstructor && assignedCourseIds.includes('python-programming'))) && (
                      <button
                        onClick={async () => {
                          const instructorId = currentUser?.uid || '';
                          const instructorEmail = (currentInstructorEmail || currentUser?.email || '').trim().toLowerCase();
                          const pythonStudents = filteredStudents.filter(student => {
                            if (!(student.enrolledCourses || []).some(course => course.courseId === 'python-programming')) return false;
                            if (!isInstructor) return true;

                            const pythonAssignments = (student.courseInstructorAssignments || [])
                              .filter(assignment => assignment.courseId === 'python-programming')
                              .sort((first, second) => new Date(second.assignedAt || 0).getTime() - new Date(first.assignedAt || 0).getTime());
                            if (pythonAssignments.length > 0) {
                              const latest = pythonAssignments[0];
                              return latest.instructorId === instructorId || latest.instructorEmail?.trim().toLowerCase() === instructorEmail;
                            }

                            const pythonCourse = courses.find(course => course.id === 'python-programming');
                            return (pythonCourse?.assignedInstructors || []).some(instructor =>
                              instructor.uid === instructorId || instructor.email.trim().toLowerCase() === instructorEmail
                            );
                          });
                          await exportPythonRubricsToExcel(pythonStudents, courses, undefined, students);
                          setExportSuccessMessage(`Exported the Python rubric for ${pythonStudents.length} assigned student records.`);
                          setTimeout(() => setExportSuccessMessage(null), 4000);
                        }}
                        disabled={filteredStudents.length === 0 || (isInstructor && !assignedCourseIds.includes('python-programming'))}
                        title="Export the separate Python Units 3-5 rubric workbook"
                        className="px-3 py-1.5 border border-blue-300 hover:bg-blue-50 text-blue-700 text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"
                      >
                        <i className="fa-solid fa-table text-blue-600"></i> Export Python Rubrics
                      </button>
                    )}

                    {/* Export CSV Button */}
                    <button
                      onClick={() => {
                        exportStudentsToCsv(filteredStudents, courses, undefined, {
                          courseId: selectedReportCourse?.id,
                          moduleId: selectedReportModule?.id,
                          includeInternalMarks: !isInstructor
                        });
                        setExportSuccessMessage(`Exported ${filteredStudents.length} filtered student records to CSV.`);
                        setTimeout(() => setExportSuccessMessage(null), 4000);
                      }}
                      disabled={filteredStudents.length === 0}
                      title={`Export ${filteredStudents.length} students matching the current filters`}
                      className="px-3 py-1.5 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <i className="fa-solid fa-file-csv text-slate-500"></i> Export CSV
                    </button>

                    <button
                      onClick={() => void loadStudents(true)}
                      className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-xs font-bold rounded-lg text-slate-600 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className={`fa-solid fa-rotate ${isLoadingStudents ? 'fa-spin' : ''}`}></i> Refresh
                    </button>
                  </div>
                </div>

                {reportModuleSummary && selectedReportModule && selectedReportCourse && (
                  <div className="mb-4 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-violet-900">
                          Unit report: {selectedReportCourse.title} / {selectedReportModule.title}
                        </div>
                        <div className="mt-1 text-[11px] text-violet-800">
                          {reportModuleSummary.studentCount} filtered students · {selectedReportModule.lessons.length} lessons · {selectedReportModule.lessons.filter(lesson =>
                            lesson.type === 'problem' || lesson.type === 'algorithm' || lesson.type === 'pseudocode' || lesson.type === 'flowchart' || lesson.type === 'mcq'
                          ).length} challenges · {reportModuleSummary.completedChallengeCount}/{reportModuleSummary.possibleChallengeCount} challenge completions
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-black text-violet-900">
                          {reportModuleSummary.completedCount}/{reportModuleSummary.possibleCount}
                        </div>
                        <div className="text-[10px] font-semibold text-violet-700">lesson completions across filtered students</div>
                      </div>
                    </div>
                    <p className="mt-2 text-[10px] text-violet-700">
                      Each student row lists completed lesson names; the Excel export includes every lesson in this unit with each student’s completion status.
                    </p>
                  </div>
                )}

                {courseResetNotification && (
                  <div className="mb-4 p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-xs font-bold text-emerald-800 flex items-center justify-between animate-in fade-in duration-200">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-circle-check text-emerald-600 text-sm"></i>
                      {courseResetNotification}
                    </div>
                    <button onClick={() => setCourseResetNotification(null)} className="text-emerald-500 hover:text-emerald-700 cursor-pointer">
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                )}

                {exportSuccessMessage && (
                  <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800 flex items-center justify-between animate-in fade-in duration-200">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-circle-check text-emerald-600 text-sm"></i>
                      {exportSuccessMessage}
                    </div>
                    <button onClick={() => setExportSuccessMessage(null)} className="text-emerald-500 hover:text-emerald-700">
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                )}

                {isLoadingStudents ? (
                  <div className="py-12 text-center text-slate-400">
                    <i className="fa-solid fa-circle-notch fa-spin text-2xl mb-2"></i>
                    <p className="text-xs">Fetching registered student progress from Firestore...</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center gap-4 mb-4 text-xs font-semibold text-slate-500">
                      <span>Visible Students: <b className="text-slate-800">{filteredStudents.length}</b></span>
                      <span>•</span>
                      <span>All Students: <b className="text-slate-800">{students.length}</b></span>
                      <span>•</span>
                      <span>{isInstructor ? 'Assigned to me' : 'Assigned Students'}: <b className={isInstructor ? 'text-blue-700' : 'text-slate-800'}>{isInstructor ? filteredStudents.length : students.filter(s => (s.assignedInstructors && s.assignedInstructors.length > 0) || (s.courseInstructorAssignments && s.courseInstructorAssignments.length > 0)).length}</b></span>
                      {isInstructor && (
                        <>
                          <span>•</span>
                          <span>My Students: <b className="text-blue-700">{filteredStudents.length}</b></span>
                        </>
                      )}
                    </div>
                    {filteredStudents.length === 0 ? (
                      <div className="py-12 text-center text-slate-400">
                        <i className="fa-solid fa-user-slash text-2xl mb-2"></i>
                        <p className="text-xs">No student records found matching search or proctoring filters.</p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase">
                            <tr>
                              <th className="p-3.5">Student Details</th>
                              <th className="p-3.5">Assigned Instructor</th>
                              <th className="p-3.5">Reg No / Section</th>
                              <th className="p-3.5">Enrolled Courses & Progress</th>
                              <th className="p-3.5">Completed Lessons</th>
                              <th className="p-3.5">
                                {selectedReportModule ? `${selectedReportModule.title} Progress` : 'Selected Unit Progress'}
                              </th>
                              <th className="p-3.5">XP & Streak</th>
                              <th className="p-3.5">Submissions</th>
                              <th className="p-3.5">Proctoring & Tab Switches</th>
                              <th className="p-3.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredStudents.map(student => (
                              <tr key={student.uid} className="hover:bg-slate-50/80 transition-colors">
                                <td className="p-3.5 align-top">
                                  <div className="flex items-center gap-3">
                                    <div className="w-9 h-9 rounded-full bg-bitwise-100 text-bitwise-700 font-bold flex items-center justify-center text-xs shrink-0 shadow-sm">
                                      {student.displayName?.charAt(0).toUpperCase()}
                                    </div>
                                    <div>
                                      <div className="font-bold text-slate-900 flex items-center gap-2">
                                        {student.displayName}
                                        <span className={`px-1.5 py-0.2 text-[10px] rounded font-semibold ${
                                          student.role === 'admin' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                                        }`}>
                                          {student.role}
                                        </span>
                                      </div>
                                      <div className="text-xs text-slate-500 font-mono">{student.email}</div>
                                      <div className="text-[10px] text-slate-500 mt-0.5">
                                        Instructor: <span className="font-semibold text-slate-700">
                                          {getCurrentStudentInstructors(student).length > 0
                                            ? getCurrentStudentInstructors(student).map((inst: any) => inst.name || inst.email || 'Assigned Instructor').join(', ')
                                            : 'Unassigned'}
                                        </span>
                                      </div>
                                      <div className="text-[10px] text-slate-400 mt-0.5">Active: {student.lastActive}</div>
                                    </div>
                                  </div>
                                </td>

                                <td className="p-3.5 align-top">
                                  <div className="space-y-1">
                                    {getCurrentStudentInstructors(student).length > 0
                                      ? getCurrentStudentInstructors(student).map((inst: any, idx: number) => (
                                          <div key={`${student.uid}-inst-${idx}`} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[10px] font-bold">
                                            <i className="fa-solid fa-user-tie text-[9px]"></i>
                                            {inst.name || inst.email || 'Assigned Instructor'}
                                          </div>
                                        ))
                                      : (
                                          <span className="text-[11px] text-slate-400 italic">Unassigned</span>
                                        )}
                                  </div>
                                </td>

                                {/* Reg No / Section / Dept */}
                                <td className="p-3.5 align-top">
                                  <div className="space-y-1">
                                    {student.regNo && (
                                      <div className="font-mono text-xs font-bold text-slate-800">{student.regNo}</div>
                                    )}
                                    {student.section && (
                                      <div className="text-[11px] text-slate-600">Sec: <span className="font-semibold">{student.section}</span></div>
                                    )}
                                    {student.dept && (
                                      <div className="text-[11px] text-slate-500">{student.dept}</div>
                                    )}
                                    {student.year && (
                                      <div className="text-[11px] text-slate-500">Year: <span className="font-semibold">{student.year}</span></div>
                                    )}
                                    {!student.regNo && !student.section && !student.dept && !student.year && (
                                      <span className="text-[11px] text-slate-300 italic">—</span>
                                    )}
                                  </div>
                                </td>

                                {/* Enrolled Courses & Detailed Progress */}
                                <td className="p-3.5 align-top max-w-xs">
                                  <div className="space-y-2">
                                    {student.enrolledCourses && student.enrolledCourses.length > 0 ? (
                                      student.enrolledCourses.slice(0, 3).map((cp) => (
                                        <div key={cp.courseId} className="bg-slate-50 border border-slate-200/80 rounded-lg p-2 text-xs">
                                          <div className="flex items-center justify-between mb-1">
                                            <span className="font-bold text-slate-800 truncate max-w-[155px]" title={cp.courseTitle}>
                                              {cp.courseTitle}
                                            </span>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                                cp.progressPercentage === 100 ? 'bg-green-100 text-green-700' :
                                                cp.progressPercentage > 0 ? 'bg-blue-100 text-blue-700' :
                                                'bg-slate-200 text-slate-600'
                                              }`}>
                                                {cp.progressPercentage}%
                                              </span>
                                            </div>
                                          </div>
                                          {/* Progress Bar */}
                                          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                            <div
                                              className={`h-full rounded-full transition-all duration-500 ${
                                                cp.progressPercentage === 100 ? 'bg-green-500' : 'bg-bitwise-500'
                                              }`}
                                              style={{ width: `${cp.progressPercentage}%` }}
                                            />
                                          </div>
                                          <div className="flex justify-between text-[10px] text-slate-500 mt-1">
                                            <span>{cp.completedLessons}/{cp.totalLessons} lessons</span>
                                            <span>{cp.problemsSolved} challenges solved</span>
                                          </div>
                                        </div>
                                      ))
                                    ) : (
                                      <span className="text-xs text-slate-400 italic">No courses enrolled</span>
                                    )}
                                    {student.enrolledCourses && student.enrolledCourses.length > 3 && (
                                      <div className="text-[10px] text-bitwise-600 font-semibold text-center">
                                        +{student.enrolledCourses.length - 3} more courses...
                                      </div>
                                    )}

                                    {canViewPythonRubric && (
                                      <div className="mt-3 border-t border-slate-200 pt-2 space-y-1.5">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Internal Marks</div>
                                        {(student.enrolledCourses || []).filter(cp => canViewInternalMarks || cp.courseId === 'python-programming').slice(0, 3).map((cp) => {
                                          const fullCourse = courses.find(c => c.id === cp.courseId);
                                          const assessment = computeInternalAssessment(student, cp.courseId, fullCourse);
                                          return (
                                            <div key={`${student.uid}-${cp.courseId}-marks`} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 border border-slate-200 px-2 py-1 text-[10px] text-slate-700">
                                              <span className="truncate max-w-[120px]" title={cp.courseTitle}>{cp.courseTitle}</span>
                                              <div className="flex items-center gap-1.5 shrink-0">
                                                <span className="font-bold text-bitwise-700">{assessment.totalInternalMarks}/100</span>
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setAssessmentBreakdown({ student, courseId: cp.courseId });
                                                  }}
                                                  className="w-5 h-5 rounded text-slate-400 hover:text-bitwise-700 hover:bg-bitwise-50 flex items-center justify-center cursor-pointer"
                                                  title="View marks breakdown and coding-test timing"
                                                >
                                                  <i className="fa-solid fa-circle-info"></i>
                                                </button>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </td>

                                <td className="p-3.5 align-top">
                                  <div className="font-bold text-slate-800 text-sm">
                                    {student.completedLessonsCount}
                                  </div>
                                  <div className="text-xs text-slate-500">lessons completed</div>
                                </td>

                                <td className="p-3.5 align-top">
                                  {(() => {
                                    const unitProgress = getStudentModuleProgress(student);
                                    if (!selectedReportModule || !unitProgress) {
                                      return <span className="text-[11px] text-slate-400">Select a course and unit</span>;
                                    }
                                    return (
                                      <div className="min-w-[180px] max-w-[260px]">
                                        <div className="font-bold text-slate-800 text-xs">
                                          {unitProgress.completedLessons.length}/{unitProgress.lessons.length} lessons
                                        </div>
                                        <div className="text-[10px] text-violet-700">
                                          {unitProgress.lessons.filter(lesson =>
                                            ['problem', 'algorithm', 'pseudocode', 'flowchart', 'mcq'].includes(lesson.type)
                                          ).filter(lesson => student.completedLessonIds?.includes(lesson.id)).length}/
                                          {unitProgress.lessons.filter(lesson =>
                                            ['problem', 'algorithm', 'pseudocode', 'flowchart', 'mcq'].includes(lesson.type)
                                          ).length} challenges completed
                                        </div>
                                        <div className="mt-1 space-y-0.5">
                                          {unitProgress.lessons.map(lesson => {
                                            const completed = student.completedLessonIds?.includes(lesson.id);
                                            return (
                                              <div
                                                key={lesson.id}
                                                className={`truncate text-[10px] ${completed ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}
                                                title={`${completed ? 'Completed' : 'Pending'}: ${lesson.title}`}
                                              >
                                                <i className={`fa-solid ${completed ? 'fa-circle-check' : 'fa-circle'} mr-1`}></i>
                                                {lesson.title}
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </td>

                                <td className="p-3.5 align-top">
                                  <div className="font-bold text-amber-600 flex items-center gap-1">
                                    ⚡ {student.xp} XP
                                  </div>
                                  <div className="text-xs text-slate-500 mt-0.5">
                                    🔥 {student.streakDays} day streak
                                  </div>
                                </td>

                                <td className="p-3.5 align-top">
                                  <div className="font-bold text-purple-700">
                                    {student.submissionsCount} runs
                                  </div>
                                  <div className="text-[11px] text-slate-400">Judge0 tests</div>
                                </td>

                                {/* Proctoring & Tab Switches Column */}
                                <td className="p-3.5 align-top">
                                  <div className="space-y-1.5">
                                    {/* Status Badge */}
                                    <div className="flex items-center gap-1.5">
                                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                                        student.proctorStatus === 'FLAGGED'
                                          ? 'bg-red-100 text-red-800 border border-red-200' :
                                        student.proctorStatus === 'WARNING' || (student.tabSwitchCount || 0) > 0
                                          ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                                        student.proctorStatus === 'EXCUSED'
                                          ? 'bg-blue-100 text-blue-800 border border-blue-200' :
                                          'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                      }`}>
                                        {student.proctorStatus === 'FLAGGED' && <i className="fa-solid fa-flag text-red-600"></i>}
                                        {student.proctorStatus === 'WARNING' && <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>}
                                        {student.proctorStatus === 'EXCUSED' && <i className="fa-solid fa-shield-halved text-blue-600"></i>}
                                        {student.proctorStatus === 'CLEAN' && (!student.tabSwitchCount || student.tabSwitchCount === 0) && (
                                          <i className="fa-solid fa-check text-emerald-600"></i>
                                        )}
                                        {student.proctorStatus === 'CLEAN' && (student.tabSwitchCount || 0) > 0 && (
                                          <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                                        )}
                                        <span>
                                          {student.tabSwitchCount || 0} Tab {student.tabSwitchCount === 1 ? 'Switch' : 'Switches'}
                                        </span>
                                      </span>
                                    </div>

                                    <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                                      <span>Status: <strong className="text-slate-700">{student.proctorStatus || 'CLEAN'}</strong></span>
                                      {student.focusLossCount ? <span>• {student.focusLossCount} blur</span> : null}
                                    </div>

                                    {student.proctorNotes && (
                                      <div className="text-[10px] text-slate-500 italic truncate max-w-[190px]" title={student.proctorNotes}>
                                        📝 {student.proctorNotes}
                                      </div>
                                    )}

                                    {/* Quick Action Marks for Admin */}
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      <button
                                        onClick={() => handleQuickProctorStatus(student, 'CLEAN', 0)}
                                        title="Mark Clean & Reset Tab Switches to 0"
                                        className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded transition-colors cursor-pointer"
                                      >
                                        ✓ Clean
                                      </button>
                                      <button
                                        onClick={() => handleQuickProctorStatus(student, 'WARNING')}
                                        title="Mark Warning Status"
                                        className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded transition-colors cursor-pointer"
                                      >
                                        ⚠️ Warn
                                      </button>
                                      <button
                                        onClick={() => handleQuickProctorStatus(student, 'FLAGGED')}
                                        title="Mark Flagged for Review / Malpractice"
                                        className="px-1.5 py-0.5 text-[10px] font-bold bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded transition-colors cursor-pointer"
                                      >
                                        🚩 Flag
                                      </button>
                                      <button
                                        onClick={() => handleQuickProctorStatus(student, 'EXCUSED')}
                                        title="Mark Excused by Instructor"
                                        className="px-1.5 py-0.5 text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded transition-colors cursor-pointer"
                                      >
                                        🛡️ Excuse
                                      </button>
                                      <button
                                        onClick={() => openStudentDetails(student)}
                                        title="Detailed Review & Notes"
                                        className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 rounded transition-colors cursor-pointer"
                                      >
                                        <i className="fa-solid fa-pen-to-square"></i>
                                      </button>
                                    </div>
                                  </div>
                                </td>

                                <td className="p-3.5 align-top text-right">
                                  <div className="flex items-center gap-2 justify-end">
                                    {!isInstructor && (
                                      <button
                                        onClick={() => handleDeleteStudent(student)}
                                        title="Delete student record from database"
                                        className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 text-[10px] font-bold rounded-lg border border-red-200 transition-colors cursor-pointer"
                                      >
                                        <i className="fa-solid fa-trash-can mr-1"></i> Delete
                                      </button>
                                    )}
                                    <button
                                      onClick={() => openStudentDetails(student)}
                                      className="px-3 py-1.5 bg-bitwise-600 hover:bg-bitwise-700 text-white font-bold text-xs rounded-lg transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <i className="fa-solid fa-chart-line"></i> View Details
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'submissions' && (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 mb-6">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Judge0 Live Execution Stream</h2>
                  <p className="text-xs text-slate-500">Every code evaluation and test run across all languages.</p>
                </div>
                <div className="flex items-center gap-3">
                  <select
                    value={submissionFilter}
                    onChange={e => setSubmissionFilter(e.target.value)}
                    className="p-1.5 border border-slate-200 rounded-lg text-xs outline-none"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="ACCEPTED">Accepted (AC)</option>
                    <option value="WRONG_ANSWER">Wrong Answer (WA)</option>
                    <option value="COMPILE_ERROR">Compile Error</option>
                    <option value="RUNTIME_ERROR">Runtime Error</option>
                  </select>
                  <button
                    onClick={loadSubmissions}
                    className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-xs font-bold rounded-lg text-slate-600 flex items-center gap-1.5"
                  >
                    <i className={`fa-solid fa-rotate ${isLoadingSubmissions ? 'fa-spin' : ''}`}></i> Refresh
                  </button>
                </div>
              </div>

              {isLoadingSubmissions ? (
                <div className="py-12 text-center text-slate-400">
                  <i className="fa-solid fa-circle-notch fa-spin text-2xl mb-2"></i>
                  <p className="text-xs">Loading submission logs from Firestore...</p>
                </div>
              ) : filteredSubmissions.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <i className="fa-solid fa-code text-2xl mb-2"></i>
                  <p className="text-xs">No submissions recorded yet. Students solving problems will appear here live.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase">
                      <tr>
                        <th className="p-3.5">User</th>
                        <th className="p-3.5">Problem</th>
                        <th className="p-3.5">Language</th>
                        <th className="p-3.5">Result</th>
                        <th className="p-3.5">Test Cases</th>
                        <th className="p-3.5">Tab Switches</th>
                        <th className="p-3.5">Time</th>
                        <th className="p-3.5">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSubmissions.map((sub, idx) => (
                        <tr key={sub.id || idx} className="hover:bg-slate-50 transition-colors">
                          <td className="p-3.5 font-bold text-slate-900">
                            {sub.username || 'Student'}
                          </td>
                          <td className="p-3.5 text-slate-800">
                            {sub.problemTitle || sub.problemId}
                          </td>
                          <td className="p-3.5">
                            <span className="font-mono text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded uppercase">
                              {sub.language}
                            </span>
                          </td>
                          <td className="p-3.5">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                              sub.status === 'ACCEPTED' ? 'bg-green-100 text-green-800' :
                              sub.status === 'WRONG_ANSWER' ? 'bg-red-100 text-red-800' :
                              'bg-amber-100 text-amber-800'
                            }`}>
                              {sub.status === 'ACCEPTED' ? '✓ Accepted' : sub.status}
                            </span>
                          </td>
                          <td className="p-3.5 text-xs text-slate-600">
                            {sub.passedTests} / {sub.totalTests} passed
                          </td>
                          <td className="p-3.5">
                            {(sub.tabSwitchesDuringTest || 0) > 0 ? (
                              <span className="px-2 py-0.5 rounded font-bold text-xs bg-amber-100 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                                <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                                {sub.tabSwitchesDuringTest} switches
                              </span>
                            ) : (
                              <span className="text-xs text-emerald-700 font-semibold inline-flex items-center gap-1">
                                <i className="fa-solid fa-check text-[10px]"></i> 0
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 text-xs font-mono text-slate-500">
                            {sub.executionTime || '0.04s'}
                          </td>
                          <td className="p-3.5 text-xs text-slate-400 font-mono">
                            {new Date(sub.timestamp || sub.createdAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* MODAL: INTERNAL ASSESSMENT BREAKDOWN                           */}
          {/* ============================================================== */}
          {assessmentBreakdown && (() => {
            const breakdownStudent = assessmentBreakdown.student;
            const breakdownCourse = courses.find(c => c.id === assessmentBreakdown.courseId);
            const assessment = computeInternalAssessment(breakdownStudent, assessmentBreakdown.courseId, breakdownCourse);
            const autoMarks = getAutoCalculatedCodingTestMarks(breakdownStudent, assessmentBreakdown.courseId, breakdownCourse);
            const courseProgress = breakdownStudent.enrolledCourses?.find(c => c.courseId === assessmentBreakdown.courseId);
            const completedLessons = courseProgress?.completedLessons || 0;
            const totalLessons = courseProgress?.totalLessons || 0;
            const acceptedProblems = (breakdownStudent.submissions || []).filter(sub => sub.courseId === assessmentBreakdown.courseId && sub.status === 'ACCEPTED' && !sub.isPractice);

            return (
              <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[60] flex items-center justify-center p-4 overflow-y-auto">
                <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8 max-h-[90vh] flex flex-col">
                  <div className="p-5 bg-slate-900 text-white flex items-center justify-between shrink-0">
                    <div>
                      <div className="flex items-center gap-2">
                        <i className="fa-solid fa-calculator text-cyan-300"></i>
                        <h2 className="text-lg font-bold">Internal Marks Breakdown</h2>
                      </div>
                      <p className="text-xs text-slate-300 mt-1">
                        {breakdownStudent.displayName} · {breakdownCourse?.title || assessmentBreakdown.courseId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAssessmentBreakdown(null)}
                      className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
                      title="Close breakdown"
                    >
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>

                  <div className="p-5 overflow-y-auto space-y-4 bg-slate-50">
                    {assessmentBreakdown.courseId === 'python-programming' ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Units 3-13</div><div className="text-xl font-black text-slate-900 mt-1">{assessment.pythonRubric?.unit3To13Score || 0}<span className="text-xs text-slate-400">/25</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Units 4-7</div><div className="text-xl font-black text-slate-900 mt-1">{assessment.pythonRubric?.unit4To7Score || 0}<span className="text-xs text-slate-400">/20</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Units 5-7</div><div className="text-xl font-black text-slate-900 mt-1">{assessment.pythonRubric?.unit5To7Score || 0}<span className="text-xs text-slate-400">/20</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Accuracy ({assessment.pythonRubric?.classLabel || 'Cohort'})</div><div className="text-xl font-black text-emerald-700 mt-1">{assessment.pythonRubric?.accuracyScore || 0}<span className="text-xs text-slate-400">/20</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Execution Time</div><div className="text-xl font-black text-cyan-700 mt-1">{assessment.pythonRubric?.executionTimeScore || 0}<span className="text-xs text-slate-400">/10</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Deadline</div><div className="text-xl font-black text-bitwise-700 mt-1">{assessment.pythonRubric?.deadlineScore ?? 5}<span className="text-xs text-slate-400">/5</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:col-span-3"><div className="text-[10px] uppercase font-bold text-slate-500">Final Internal</div><div className="text-xl font-black text-bitwise-700 mt-1">{assessment.totalInternalMarks}<span className="text-xs text-slate-400">/100</span></div></div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Learning</div><div className="text-xl font-black text-slate-900 mt-1">{assessment.learningScore}<span className="text-xs text-slate-400">/25</span></div><div className="text-[10px] text-slate-500">{completedLessons}/{totalLessons} lessons</div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Coding Tests</div><div className="text-xl font-black text-cyan-700 mt-1">{assessment.codingTest1Marks + assessment.codingTest2Marks}<span className="text-xs text-slate-400">/50</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Efficiency</div><div className="text-xl font-black text-emerald-700 mt-1">{assessment.efficiencyScore}<span className="text-xs text-slate-400">/25</span></div></div>
                        <div className="bg-white border border-slate-200 rounded-xl p-3"><div className="text-[10px] uppercase font-bold text-slate-500">Final Internal</div><div className="text-xl font-black text-bitwise-700 mt-1">{assessment.totalInternalMarks}<span className="text-xs text-slate-400">/100</span></div></div>
                      </div>
                    )}

                    {assessmentBreakdown.courseId !== 'python-programming' && (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                      <div className="p-3 border-b border-slate-200 flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Coding-test solving evidence</h3>
                          <p className="text-[11px] text-slate-500">Time is measured from the first attempt to the first accepted solution.</p>
                        </div>
                        <span className="text-xs font-bold text-cyan-700">{autoMarks.totalCodingTestMarks}/50 auto marks</span>
                      </div>
                      {autoMarks.problemDetails.length === 0 ? (
                        <div className="p-5 text-center text-xs text-slate-400">No coding-test problems are scheduled for this course.</div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {autoMarks.problemDetails.map(detail => (
                            <div key={`${detail.test}-${detail.problemId}`} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-800">{detail.problemId}</div>
                                <div className="text-[10px] text-slate-500">{detail.test} · {detail.attempts} attempt{detail.attempts === 1 ? '' : 's'}</div>
                              </div>
                              <div className="flex items-center gap-3 text-[11px]">
                                <span className={detail.accepted ? 'text-emerald-700 font-bold' : 'text-slate-400 font-semibold'}>
                                  {detail.accepted ? 'Accepted' : 'Not accepted'}
                                </span>
                                <span className="text-slate-600">{detail.elapsedMinutes === null ? 'Time unavailable' : `${detail.elapsedMinutes.toFixed(1)} min`}</span>
                                <span className="font-bold text-cyan-700">{detail.marks}/25</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    )}

                    <div className="bg-cyan-50 border border-cyan-200 rounded-xl p-3 text-[11px] text-cyan-900">
                      <i className="fa-solid fa-circle-info mr-1.5"></i>
                      {assessmentBreakdown.courseId === 'python-programming'
                        ? `Final score = Units 3-13 (${assessment.pythonRubric?.unit3To13Score || 0}) + Units 4-7 (${assessment.pythonRubric?.unit4To7Score || 0}) + Units 5-7 (${assessment.pythonRubric?.unit5To7Score || 0}) + Accuracy (${assessment.pythonRubric?.accuracyScore || 0}) + Execution Time (${assessment.pythonRubric?.executionTimeScore || 0}) + Deadline (${assessment.pythonRubric?.deadlineScore ?? 5}).`
                        : `Final score = Learning (${assessment.learningScore}) + Coding Tests (${assessment.codingTest1Marks + assessment.codingTest2Marks}) + Efficiency (${assessment.efficiencyScore}), then the ${assessment.deadlinePenaltyPercent}% deadline penalty is applied.`}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* ============================================================== */}
          {/* MODAL 1: DETAILED STUDENT PROGRESS DRILLDOWN                   */}
          {/* ============================================================== */}
          {selectedStudentForDetails && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white rounded-2xl max-w-4xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8 max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95 duration-200">
                {/* Header */}
                <div className="p-6 bg-slate-900 text-white flex items-center justify-between shrink-0">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-bitwise-600 text-white font-black text-xl flex items-center justify-center shadow-lg">
                      {selectedStudentForDetails.displayName.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-xl font-bold text-white">{selectedStudentForDetails.displayName}</h2>
                        <span className="px-2 py-0.5 rounded text-xs font-bold bg-white/10 text-white uppercase font-mono">
                          {selectedStudentForDetails.role}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 font-mono mt-0.5">{selectedStudentForDetails.email}</p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {selectedStudentForDetails.regNo && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[10px] font-mono">Reg: <strong>{selectedStudentForDetails.regNo}</strong></span>
                        )}
                        {selectedStudentForDetails.section && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[10px] font-mono">Sec: <strong>{selectedStudentForDetails.section}</strong></span>
                        )}
                        {selectedStudentForDetails.dept && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[10px] font-mono">Dept: <strong>{selectedStudentForDetails.dept}</strong></span>
                        )}
                        {selectedStudentForDetails.year && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[10px] font-mono">Year: <strong>{selectedStudentForDetails.year}</strong></span>
                        )}
                        {selectedStudentForDetails.dob && (
                          <span className="px-1.5 py-0.5 bg-white/10 rounded text-[10px] font-mono">DOB: <strong>{selectedStudentForDetails.dob}</strong></span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right hidden sm:block">
                      <div className="text-xs font-bold text-amber-400">⚡ {selectedStudentForDetails.xp} XP Earned</div>
                      <div className="text-[11px] text-slate-400">🔥 {selectedStudentForDetails.streakDays} Day Streak</div>
                    </div>
                    <button
                      onClick={() => exportStudentsToExcel([selectedStudentForDetails], courses, undefined, {
                        includeInternalMarks: !isInstructor
                      })}
                      title="Export this student's progress report to Excel"
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <i className="fa-solid fa-file-excel"></i> Export (.xls)
                    </button>
                    <button
                      onClick={() => setSelectedStudentForDetails(null)}
                      className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                </div>

                {/* Modal Body */}
                <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-slate-50">
                  {/* PROCTORING & EXAM INTEGRITY CENTER */}
                  <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold text-sm shadow-2xs">
                          <i className="fa-solid fa-shield-halved"></i>
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Proctoring & Exam Integrity Center</h3>
                          <p className="text-xs text-slate-500">Live tab switch tracking, window blur logging, and instructor audit marks.</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                          proctorStatusEdit === 'FLAGGED' ? 'bg-red-100 text-red-800 border border-red-300' :
                          proctorStatusEdit === 'WARNING' ? 'bg-amber-100 text-amber-800 border border-amber-300' :
                          proctorStatusEdit === 'EXCUSED' ? 'bg-blue-100 text-blue-800 border border-blue-300' :
                          'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        }`}>
                          {proctorStatusEdit === 'FLAGGED' && <><i className="fa-solid fa-flag text-red-600"></i> FLAGGED</>}
                          {proctorStatusEdit === 'WARNING' && <><i className="fa-solid fa-triangle-exclamation text-amber-600"></i> WARNING</>}
                          {proctorStatusEdit === 'EXCUSED' && <><i className="fa-solid fa-shield-halved text-blue-600"></i> EXCUSED</>}
                          {proctorStatusEdit === 'CLEAN' && <><i className="fa-solid fa-circle-check text-emerald-600"></i> VERIFIED CLEAN</>}
                        </span>
                      </div>
                    </div>

                    {/* Live Counters */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold mb-1">
                          <span>Tab Switches in Tests</span>
                          <i className="fa-solid fa-arrow-right-arrow-left text-slate-400"></i>
                        </div>
                        <div className="flex items-center justify-between mt-2">
                          <span className="text-2xl font-black text-slate-900">{tabSwitchCountEdit}</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setTabSwitchCountEdit(Math.max(0, tabSwitchCountEdit - 1))}
                              className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center text-xs shadow-2xs cursor-pointer"
                              title="Decrement switch count"
                            >
                              -
                            </button>
                            <button
                              type="button"
                              onClick={() => setTabSwitchCountEdit(tabSwitchCountEdit + 1)}
                              className="w-7 h-7 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center text-xs shadow-2xs cursor-pointer"
                              title="Increment switch count"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTabSwitchCountEdit(0);
                                setProctorStatusEdit('CLEAN');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-[11px] cursor-pointer"
                              title="Reset switches to 0"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">Recorded across all proctored problems</div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold mb-1">
                          <span>Window Focus Losses</span>
                          <i className="fa-solid fa-eye-slash text-slate-400"></i>
                        </div>
                        <div className="text-2xl font-black text-slate-900 mt-2">
                          {selectedStudentForDetails.focusLossCount || 0}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">Window blur / clicking outside events</div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold mb-1">
                          <span>Modal Exit Attempts</span>
                          <i className="fa-solid fa-arrow-right-from-bracket text-slate-400"></i>
                        </div>
                        <div className="text-2xl font-black text-slate-900 mt-2">
                          {selectedStudentForDetails.testExitAttempts || 0}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1">Attempts to leave problem while locked</div>
                      </div>

                    </div>

                    {/* Admin Status Chooser */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                        Set Proctoring Status / Decision
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <button
                          type="button"
                          onClick={() => setProctorStatusEdit('CLEAN')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            proctorStatusEdit === 'CLEAN'
                              ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-300'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-emerald-800">
                            <i className="fa-solid fa-circle-check text-emerald-600"></i> Clean / Verified
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">No infractions detected</div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setProctorStatusEdit('WARNING')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            proctorStatusEdit === 'WARNING'
                              ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-300'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-amber-800">
                            <i className="fa-solid fa-triangle-exclamation text-amber-600"></i> Warning
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">1-3 minor tab switches</div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setProctorStatusEdit('FLAGGED')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            proctorStatusEdit === 'FLAGGED'
                              ? 'bg-red-50 border-red-400 ring-2 ring-red-300'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-red-800">
                            <i className="fa-solid fa-flag text-red-600"></i> Flagged
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">Repeated tab switches / cheats</div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setProctorStatusEdit('EXCUSED')}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            proctorStatusEdit === 'EXCUSED'
                              ? 'bg-blue-50 border-blue-400 ring-2 ring-blue-300'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-bold text-xs text-blue-800">
                            <i className="fa-solid fa-shield-halved text-blue-600"></i> Excused
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">Approved by instructor</div>
                        </button>
                      </div>
                    </div>

                    {/* Review Notes & Save Action */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                          Instructor Review Notes & Justification
                        </label>
                        {selectedStudentForDetails.proctorReviewedAt && (
                          <span className="text-[11px] text-slate-400 font-mono">
                            Last reviewed: {selectedStudentForDetails.proctorReviewedAt} ({selectedStudentForDetails.proctorReviewedBy || 'Admin'})
                          </span>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={proctorNotesEdit}
                        onChange={e => setProctorNotesEdit(e.target.value)}
                        placeholder="e.g., Student triggered 2 tab switches during coding challenge; verified and cleared after review..."
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 outline-none focus:bg-white focus:border-bitwise-500 transition-all font-sans"
                      />

                      <div className="flex items-center justify-between pt-1">
                        <div>
                          {proctorSaveSuccess && (
                            <span className="text-xs font-bold text-emerald-700 flex items-center gap-1.5 animate-in fade-in">
                              <i className="fa-solid fa-circle-check"></i> {proctorSaveSuccess}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={handleSaveModalProctorReview}
                          disabled={isSavingProctorReview}
                          className="px-4 py-2 bg-bitwise-600 hover:bg-bitwise-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          {isSavingProctorReview ? (
                            <i className="fa-solid fa-spinner fa-spin"></i>
                          ) : (
                            <i className="fa-solid fa-floppy-disk"></i>
                          )}
                          Save Proctoring Review
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Course Enrollment & Progress Breakdown */}
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                        <i className="fa-solid fa-graduation-cap text-bitwise-600"></i>
                        Enrolled Courses & Progress Breakdown
                      </h3>
                      <span className="text-xs font-semibold text-slate-500">
                        {selectedStudentForDetails.enrolledCourses?.length || 0} Tracks Tracked
                      </span>
                    </div>

                    {courseResetNotification && (
                      <div className="mb-3 p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-xs font-bold text-emerald-800 flex items-center justify-between animate-in fade-in">
                        <div className="flex items-center gap-2">
                          <i className="fa-solid fa-circle-check text-emerald-600"></i>
                          {courseResetNotification}
                        </div>
                        <button onClick={() => setCourseResetNotification(null)} className="text-emerald-600 hover:text-emerald-800 cursor-pointer">
                          <i className="fa-solid fa-xmark"></i>
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {(selectedStudentForDetails.enrolledCourses || []).map((cp) => {
                        const fullCourse = courses.find(c => c.id === cp.courseId);
                        const isExpanded = expandedCourseId === cp.courseId;

                        return (
                          <div
                            key={cp.courseId}
                            className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-slate-900 text-sm leading-snug">
                                  {cp.courseTitle}
                                </div>
                                <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-bold rounded mt-1">
                                  {cp.level}
                                </span>
                              </div>
                              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                                cp.progressPercentage === 100 ? 'bg-green-100 text-green-800' :
                                cp.progressPercentage > 0 ? 'bg-bitwise-100 text-bitwise-800' :
                                'bg-slate-100 text-slate-600'
                              }`}>
                                {cp.progressPercentage}% Done
                              </span>
                            </div>

                            {/* Progress Bar */}
                            <div className="space-y-1">
                              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${
                                    cp.progressPercentage === 100 ? 'bg-green-500' : 'bg-bitwise-600'
                                  }`}
                                  style={{ width: `${cp.progressPercentage}%` }}
                                />
                              </div>
                              <div className="flex justify-between text-xs text-slate-500 font-medium">
                                <span>{cp.completedLessons} of {cp.totalLessons} lessons</span>
                                <span>{cp.problemsSolved} challenges solved</span>
                              </div>
                            </div>

                            {/* Course Actions: Syllabus */}
                            <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                              {fullCourse && fullCourse.modules ? (
                                <button
                                  onClick={() => setExpandedCourseId(isExpanded ? null : cp.courseId)}
                                  className="text-xs text-bitwise-600 hover:text-bitwise-700 font-bold flex items-center gap-1 cursor-pointer"
                                >
                                  <i className={`fa-solid fa-chevron-${isExpanded ? 'up' : 'down'} text-[10px]`}></i>
                                  {isExpanded ? 'Hide Syllabus' : 'View Syllabus Checklist'}
                                </button>
                              ) : (
                                <div />
                              )}

                            </div>

                            {(canViewInternalMarks || (canViewPythonRubric && cp.courseId === 'python-programming')) && (
                              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Internal Marks</span>
                                  <span className="text-[11px] font-bold text-bitwise-700">
                                    {computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).totalInternalMarks}/100
                                  </span>
                                </div>

                                {cp.courseId === 'python-programming' ? (
                                  (() => {
                                    const pythonAssessment = computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse);
                                    const rubric = pythonAssessment.pythonRubric;
                                    return (
                                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Units 3-13</div><div className="mt-1 font-bold text-slate-900">{rubric?.unit3To13Score || 0}/25</div></div>
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Units 4-7</div><div className="mt-1 font-bold text-slate-900">{rubric?.unit4To7Score || 0}/20</div></div>
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Units 5-7</div><div className="mt-1 font-bold text-slate-900">{rubric?.unit5To7Score || 0}/20</div></div>
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Accuracy ({rubric?.classLabel || 'Cohort'}) · Strength {rubric?.classStrength || 0}</div><div className="mt-1 font-bold text-slate-900">{rubric?.accuracyScore || 0}/20</div></div>
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Execution Time</div><div className="mt-1 font-bold text-slate-900">{rubric?.executionTimeScore || 0}/10</div></div>
                                        <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Deadline</div><div className="mt-1 font-bold text-slate-900">{rubric?.deadlineScore ?? 5}/5</div></div>
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                                    <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Learning 25%</div><div className="mt-1 font-bold text-slate-900">{computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).learningScore}%</div></div>
                                    <div className="bg-white border border-slate-200 rounded-lg p-2"><div className="text-slate-500">Efficiency 25%</div><div className="mt-1 font-bold text-slate-900">{computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).efficiencyScore}%</div></div>
                                  </div>
                                )}

                                <div className="space-y-2 text-[11px]">
                                  {cp.courseId !== 'python-programming' && (
                                    <div className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-2 py-1.5">
                                      <span>Deadline Penalty</span>
                                      <span className="min-w-[3.5rem] rounded bg-slate-100 px-2 py-1 text-right font-bold text-slate-700">
                                        {computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).deadlinePenaltyPercent}%
                                      </span>
                                    </div>
                                  )}

                                  {cp.courseId !== 'python-programming' && (
                                    <>
                                  <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <span>Coding Test 1</span>
                                      <input
                                        type="date"
                                        value={(fullCourse?.codingTestSchedule?.codingTest1Date || selectedStudentForDetails.scheduledCodingTests?.[cp.courseId]?.codingTest1Date || '')}
                                        onChange={async (e) => {
                                          await handleStudentCodingTestScheduleUpdate(selectedStudentForDetails, cp.courseId, 'codingTest1Date', e.target.value);
                                        }}
                                        className="border border-slate-200 rounded px-1.5 py-1 focus:outline-none focus:border-bitwise-500"
                                      />
                                    </div>
                                    <label className="flex items-center justify-between gap-2">
                                      <span>Enable Marks</span>
                                      <input
                                        type="checkbox"
                                        checked={computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest1Enabled}
                                        onChange={async (e) => {
                                          const current = computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse);
                                          await updateStudentInternalAssessment(selectedStudentForDetails, cp.courseId, {
                                            codingTest1Enabled: e.target.checked,
                                            codingTest1Marks: e.target.checked ? (current.codingTest1Marks || 0) : 0
                                          });
                                        }}
                                      />
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={25}
                                      value={computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest1Marks}
                                      disabled={!computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest1Enabled}
                                      onChange={async (e) => {
                                        const value = Math.min(25, Math.max(0, Number(e.target.value || 0)));
                                        await updateStudentInternalAssessment(selectedStudentForDetails, cp.courseId, {
                                          codingTest1Enabled: true,
                                          codingTest1Marks: value
                                        });
                                      }}
                                      className="w-full border border-slate-200 rounded px-2 py-1.5 focus:outline-none focus:border-bitwise-500 disabled:bg-slate-100"
                                    />
                                  </div>

                                  <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <span>Coding Test 2</span>
                                      <input
                                        type="date"
                                        value={(fullCourse?.codingTestSchedule?.codingTest2Date || selectedStudentForDetails.scheduledCodingTests?.[cp.courseId]?.codingTest2Date || '')}
                                        onChange={async (e) => {
                                          await handleStudentCodingTestScheduleUpdate(selectedStudentForDetails, cp.courseId, 'codingTest2Date', e.target.value);
                                        }}
                                        className="border border-slate-200 rounded px-1.5 py-1 focus:outline-none focus:border-bitwise-500"
                                      />
                                    </div>
                                    <label className="flex items-center justify-between gap-2">
                                      <span>Enable Marks</span>
                                      <input
                                        type="checkbox"
                                        checked={computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest2Enabled}
                                        onChange={async (e) => {
                                          const current = computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse);
                                          await updateStudentInternalAssessment(selectedStudentForDetails, cp.courseId, {
                                            codingTest2Enabled: e.target.checked,
                                            codingTest2Marks: e.target.checked ? (current.codingTest2Marks || 0) : 0
                                          });
                                        }}
                                      />
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={25}
                                      value={computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest2Marks}
                                      disabled={!computeInternalAssessment(selectedStudentForDetails, cp.courseId, fullCourse).codingTest2Enabled}
                                      onChange={async (e) => {
                                        const value = Math.min(25, Math.max(0, Number(e.target.value || 0)));
                                        await updateStudentInternalAssessment(selectedStudentForDetails, cp.courseId, {
                                          codingTest2Enabled: true,
                                          codingTest2Marks: value
                                        });
                                      }}
                                      className="w-full border border-slate-200 rounded px-2 py-1.5 focus:outline-none focus:border-bitwise-500 disabled:bg-slate-100"
                                    />
                                  </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* Expandable Syllabus Checklist */}
                            {isExpanded && fullCourse && fullCourse.modules && (
                              <div className="mt-2 space-y-2 max-h-48 overflow-y-auto pr-1">
                                {fullCourse.modules.map(mod => {
                                  const effectiveDeadline = selectedStudentForDetails.moduleDeadlineOverrides?.[cp.courseId]?.[mod.id] || mod.endDate;
                                  const moduleCounts = getModuleCurriculumCounts(mod);
                                  return (
                                    <div key={mod.id} className="bg-slate-50 p-2 rounded-lg text-xs">
                                      <div className="font-bold text-slate-700 mb-1 text-[11px] flex items-center justify-between gap-2">
                                        <span>{mod.title} · {moduleCounts.lessons} lessons · {moduleCounts.challenges} challenges</span>
                                        <div className="flex items-center gap-1">
                                          {mod.unlockedForAllStudents && (
                                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
                                              Unlocked for all
                                            </span>
                                          )}
                                          {(() => {
                                            const moduleLessonIds = mod.lessons.map(lesson => lesson.id);
                                            const moduleCompletedCount = moduleLessonIds.filter(id => selectedStudentForDetails.completedLessonIds?.includes(id)).length;
                                            const hasModuleCreativeSubmission = selectedStudentForDetails.creativeSubmissions?.some(submission =>
                                              submission.courseId === cp.courseId && moduleLessonIds.includes(submission.lessonId)
                                            );
                                            const hasModuleSubmission = selectedStudentForDetails.submissions?.some(submission =>
                                              submission.courseId === cp.courseId && moduleLessonIds.includes(submission.problemId)
                                            );
                                            const canReset = moduleCompletedCount > 0 || hasModuleCreativeSubmission || hasModuleSubmission;
                                            return (
                                              <button
                                                type="button"
                                                disabled={!canReset}
                                                onClick={() => initiateResetCourseProgress(
                                                  selectedStudentForDetails,
                                                  cp.courseId,
                                                  cp.courseTitle,
                                                  mod.id,
                                                  mod.title,
                                                  moduleCompletedCount
                                                )}
                                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                  canReset
                                                    ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 cursor-pointer'
                                                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                                }`}
                                                title={`Reset ${mod.title} progress`}
                                              >
                                                <i className="fa-solid fa-rotate-left text-[9px]"></i>
                                                Reset Unit
                                              </button>
                                            );
                                          })()}
                                          {selectedStudentForDetails.moduleDeadlineOverrides?.[cp.courseId]?.[mod.id] && (
                                            <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-700 px-1.5 py-0.5 font-bold uppercase tracking-wide">
                                              Extended
                                            </span>
                                          )}
                                          {(isInstructor || !isInstructor) && (
                                            <label className="flex items-center gap-1 bg-white border border-slate-200 rounded px-1.5 py-0.5 text-[10px] text-slate-600">
                                              <span>Extend</span>
                                              <input
                                                type="date"
                                                value={selectedStudentForDetails.moduleDeadlineOverrides?.[cp.courseId]?.[mod.id] || mod.endDate || ''}
                                                onChange={async (e) => {
                                                  await handleModuleDeadlineOverride(selectedStudentForDetails, cp.courseId, mod.id, e.target.value);
                                                }}
                                                className="bg-transparent outline-none"
                                              />
                                            </label>
                                          )}
                                        </div>
                                      </div>
                                      <div className="space-y-1 pl-2">
                                        {mod.lessons.map(les => {
                                          const isCompleted = selectedStudentForDetails.completedLessonIds?.includes(les.id);
                                          return (
                                            <div key={les.id} className="flex items-center justify-between text-[11px]">
                                              <span className={`truncate max-w-[200px] ${isCompleted ? 'text-slate-900 font-semibold' : 'text-slate-500'}`}>
                                                {les.title}
                                              </span>
                                              <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${isCompleted ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-500'}`}>
                                                {isCompleted ? '✓ Completed' : 'Pending'}
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                      {effectiveDeadline && (
                                        <div className="mt-2 text-[10px] text-amber-700 font-semibold bg-amber-50 border border-amber-200 rounded px-2 py-1">
                                          Effective deadline: {new Date(effectiveDeadline).toLocaleDateString()}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Submissions History for this student */}
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-3 flex items-center gap-2">
                      <i className="fa-solid fa-diagram-project text-cyan-600"></i>
                      Creative Challenge & MCQ Submissions
                    </h3>
                    {selectedStudentForDetails.creativeSubmissions && selectedStudentForDetails.creativeSubmissions.length > 0 ? (
                      <div className="space-y-3">
                        {selectedStudentForDetails.creativeSubmissions.map(submission => (
                          <div key={submission.id} className="bg-white rounded-xl border border-cyan-200 overflow-hidden shadow-sm">
                            <div className="p-3 bg-cyan-50/60 border-b border-cyan-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-900">{submission.lessonTitle}</div>
                                <div className="text-[10px] text-slate-500 uppercase">{submission.challengeType} · {new Date(submission.submittedAt).toLocaleString()}</div>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                  {submission.challengeType === 'mcq'
                                    ? submission.mcqMode === 'test'
                                      ? `Score · ${submission.mcqCorrectCount ?? 0}/${submission.mcqTotalQuestions ?? 0} · ${submission.mcqScorePercent ?? 0}%`
                                      : 'Practice · Unscored'
                                    : `${submission.status} · ${submission.points} points`}
                                </span>
                                {selectedStudentForDetails.redoCreativeChallengeLessonIds?.includes(submission.lessonId) ? (
                                  <span className="px-2 py-1 rounded-full bg-violet-100 text-violet-800 border border-violet-200 text-[10px] font-bold">Redo requested</span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={requestingRedoLessonId === submission.lessonId}
                                    onClick={() => handleRequestCreativeRedo(selectedStudentForDetails, submission.courseId, submission)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[10px] font-bold text-violet-700 hover:bg-violet-100 disabled:opacity-50"
                                    title="Make this challenge available to the student again"
                                  >
                                    <i className="fa-solid fa-rotate-left"></i>
                                    {requestingRedoLessonId === submission.lessonId ? 'Requesting...' : 'Request Redo'}
                                  </button>
                                )}
                              </div>
                            </div>
                            {submission.challengeType === 'mcq' ? (
                              <div className="m-3 space-y-3">
                                {submission.mcqMode === 'test' && (
                                  <p className="text-[10px] font-semibold text-slate-500">
                                    Tab switches: {submission.tabSwitchesDuringTest ?? 0} · Fullscreen exits: {submission.fullscreenExitsDuringTest ?? 0} · Split-screen detections: {submission.splitScreenDetectionsDuringTest ?? 0}
                                  </p>
                                )}
                                {(submission.mcqQuestions || []).map((question, questionIndex) => {
                                  const selectedOptionId = submission.mcqAnswers?.[question.id];
                                  const selectedOption = question.options.find(option => option.id === selectedOptionId);
                                  const isCorrect = selectedOptionId === question.correctOptionId;
                                  return (
                                    <section key={question.id} className="rounded-lg border border-violet-200 bg-violet-50/50 p-3">
                                      <div className="text-xs font-bold text-slate-900">
                                        {questionIndex + 1}. {question.question}
                                      </div>
                                      <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                                        <span className={`rounded-full px-2 py-1 font-bold ${isCorrect ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                                          Selected: {selectedOption?.text || 'Not answered'}
                                        </span>
                                        {!isCorrect && (
                                          <span className="rounded-full bg-emerald-100 px-2 py-1 font-bold text-emerald-800">
                                            Correct: {question.options.find(option => option.id === question.correctOptionId)?.text || 'Not configured'}
                                          </span>
                                        )}
                                      </div>
                                      <p className="mt-2 text-[11px] leading-relaxed text-slate-600">{question.explanation}</p>
                                    </section>
                                  );
                                })}
                                {!(submission.mcqQuestions || []).length && (
                                  Object.entries(submission.mcqAnswers || {}).map(([questionId, optionId]) => (
                                    <div key={questionId} className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs">
                                      <span className="font-bold text-violet-900">Question:</span>{' '}
                                      <span className="text-slate-600">{questionId}</span>
                                      <span className="ml-2 font-bold text-violet-900">Selected option:</span>{' '}
                                      <span className="font-mono text-slate-700">{optionId}</span>
                                    </div>
                                  ))
                                )}
                              </div>
                            ) : submission.answerText ? (
                              <pre className="m-3 p-3 rounded-lg bg-slate-950 text-emerald-300 text-xs whitespace-pre-wrap font-mono overflow-x-auto">{submission.answerText}</pre>
                            ) : submission.challengeType === 'flowchart' ? (
                              <div className="p-4 bg-slate-50">
                                <div className="flex flex-col items-center">
                                  {(submission.flowNodes || []).map((node, index) => {
                                    const nodeStyle = node.type === 'Start / End'
                                      ? 'rounded-full border-2 border-emerald-400 bg-emerald-50 text-emerald-900'
                                      : node.type === 'Decision'
                                        ? '[clip-path:polygon(50%_0%,100%_50%,50%_100%,0%_50%)] border-2 border-amber-400 bg-amber-50 text-amber-900'
                                        : node.type === 'Input / Output'
                                          ? 'skew-x-[-10deg] border-2 border-blue-400 bg-blue-50 text-blue-900'
                                          : 'rounded-lg border-2 border-violet-400 bg-violet-50 text-violet-900';
                                    const nodeIcon = node.type === 'Start / End'
                                      ? 'fa-circle-play'
                                      : node.type === 'Decision'
                                        ? 'fa-code-branch'
                                        : node.type === 'Input / Output'
                                          ? 'fa-right-left'
                                          : 'fa-gears';
                                    return (
                                      <React.Fragment key={node.id || `${submission.id}-${index}`}>
                                        <div className={`w-full max-w-sm min-h-[58px] px-5 py-2 flex items-center justify-center gap-2 text-center shadow-sm ${nodeStyle}`}>
                                          <i className={`fa-solid ${nodeIcon} shrink-0`}></i>
                                          <div>
                                            <div className="text-[9px] font-bold uppercase tracking-wide opacity-70">{node.type}</div>
                                            <div className="text-xs font-semibold break-words">{node.text || '(empty step)'}</div>
                                          </div>
                                        </div>
                                        {node.type === 'Decision' && node.branches && (
                                          <>
                                            <div className="my-2 text-slate-400"><i className="fa-solid fa-code-branch text-xs"></i></div>
                                            <div className="grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
                                              {(['yes', 'no'] as const).map(branch => (
                                                <div key={`${node.id}-${branch}`} className={`rounded-lg border p-2 ${branch === 'yes' ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
                                                  <div className={`mb-1 text-center text-[9px] font-black uppercase ${branch === 'yes' ? 'text-emerald-700' : 'text-rose-700'}`}>
                                                    {branch}
                                                  </div>
                                                  {(node.branches?.[branch] || []).map((step, stepIndex) => (
                                                    <div key={step.id} className="mb-1 rounded bg-white px-2 py-1 text-center text-[10px] text-slate-700">
                                                      {step.text || `(empty ${branch} step ${stepIndex + 1})`}
                                                    </div>
                                                  ))}
                                                  {(node.branches?.[branch] || []).length === 0 && (
                                                    <div className="text-center text-[10px] text-slate-400">(no steps)</div>
                                                  )}
                                                </div>
                                              ))}
                                            </div>
                                            <div className="my-2 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[8px] font-bold uppercase text-violet-700">
                                              Branches merge
                                            </div>
                                          </>
                                        )}
                                        {index < (submission.flowNodes || []).length - 1 && (
                                          <div className="h-7 flex flex-col items-center justify-center text-slate-400">
                                            <div className="h-4 border-l-2 border-dashed border-slate-300"></div>
                                            <i className="fa-solid fa-chevron-down text-[10px]"></i>
                                          </div>
                                        )}
                                      </React.Fragment>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : (
                              <div className="p-3 space-y-2">
                                {(submission.flowNodes || []).map((node, index) => (
                                  <React.Fragment key={node.id}>
                                    <div className="flex items-center gap-2 text-xs">
                                      <span className="w-5 h-5 rounded-full bg-cyan-100 text-cyan-700 flex items-center justify-center font-bold">{index + 1}</span>
                                      <span className="font-bold text-slate-600">{node.type}</span>
                                      <span className="text-slate-800">{node.text || '(empty step)'}</span>
                                    </div>
                                    {node.type === 'Decision' && node.branches && (
                                      <div className="ml-7 grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        {(['yes', 'no'] as const).map(branch => (
                                          <div key={`${node.id}-${branch}`} className={`rounded-lg border p-2 ${branch === 'yes' ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
                                            <div className="text-[10px] font-bold uppercase">{branch} path</div>
                                            {(node.branches?.[branch] || []).map(step => (
                                              <div key={step.id} className="mt-1 text-xs text-slate-700">{step.text || '(empty step)'}</div>
                                            ))}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </React.Fragment>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="bg-white rounded-xl p-6 border border-slate-200 text-center text-slate-400 text-xs">No creative challenge submissions yet.</div>
                    )}
                  </div>

                  {/* Submissions History for this student */}
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-3 flex items-center gap-2">
                      <i className="fa-solid fa-code text-bitwise-600"></i>
                      Student Code Submissions
                    </h3>

                    {isLoadingStudentSubmissions && (
                      <p className="mb-3 text-xs text-slate-500">Loading this student's submission history...</p>
                    )}
                    {studentSubmissionsLoadError && (
                      <p className="mb-3 text-xs text-red-600">{studentSubmissionsLoadError}</p>
                    )}
                    {selectedStudentForDetails.submissions && selectedStudentForDetails.submissions.length > 0 ? (
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600 uppercase">
                            <tr>
                              <th className="p-3">Problem</th>
                              <th className="p-3">Language</th>
                              <th className="p-3">Status</th>
                              <th className="p-3">Passed</th>
                              <th className="p-3">Tab Switches</th>
                              <th className="p-3">Time</th>
                              <th className="p-3 text-right">Inspect</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {selectedStudentForDetails.submissions.map((sub, idx) => (
                              <tr key={sub.id || idx} className="hover:bg-slate-50">
                                <td className="p-3 font-semibold text-slate-800">
                                  {sub.problemTitle || sub.problemId}
                                </td>
                                <td className="p-3 font-mono uppercase text-slate-600">
                                  {sub.language}
                                </td>
                                <td className="p-3">
                                  <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                                    sub.status === 'ACCEPTED' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                                  }`}>
                                    {sub.status === 'ACCEPTED' ? 'Accepted' : sub.status}
                                  </span>
                                </td>
                                <td className="p-3 text-slate-600">
                                  {sub.passedTests} / {sub.totalTests}
                                </td>
                                <td className="p-3">
                                  {(sub.tabSwitchesDuringTest || 0) > 0 ? (
                                    <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-amber-100 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                                      <i className="fa-solid fa-triangle-exclamation text-amber-600"></i>
                                      {sub.tabSwitchesDuringTest} switches
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-emerald-700 font-semibold inline-flex items-center gap-1">
                                      <i className="fa-solid fa-check text-[10px]"></i> 0 switches
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-slate-400 font-mono">
                                  {sub.timestamp}
                                </td>
                                <td className="p-3 text-right">
                                  <button
                                    onClick={() => setInspectedSubmission(sub)}
                                    className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded font-bold text-[11px] transition-colors cursor-pointer"
                                  >
                                    View Code
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="bg-white rounded-xl p-8 border border-slate-200 text-center text-slate-400 text-xs">
                        <i className="fa-solid fa-code-branch text-2xl mb-1 text-slate-300"></i>
                        <p>No active problem submission records found yet for this student.</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="p-4 bg-white border-t border-slate-200 flex items-center justify-between">
                  <div className="text-xs text-slate-500 font-mono">
                    UID: <span className="font-bold text-slate-700">{selectedStudentForDetails.uid}</span>
                  </div>
                  <button
                    onClick={() => setSelectedStudentForDetails(null)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 font-bold text-xs text-slate-700 rounded-xl"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* MODAL: CONFIRM COURSE PROGRESS RESET                           */}
          {/* ============================================================== */}
          {resetConfirmState.isOpen && resetConfirmState.student && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95">
                <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center text-xl mb-4">
                  <i className="fa-solid fa-rotate-left"></i>
                </div>
                <h3 className="text-lg font-bold text-slate-900 mb-2">
                  Reset Unit Progress?
                </h3>
                <p className="text-sm text-slate-600 mb-4 leading-relaxed">
                  Are you sure you want to reset <span className="font-bold text-slate-900">{resetConfirmState.student.displayName}</span>'s progress for <span className="font-bold text-bitwise-700">{resetConfirmState.moduleTitle}</span>?
                </p>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 mb-5 space-y-2 text-xs text-slate-600">
                  <div className="flex items-center gap-2 font-medium">
                    <i className="fa-solid fa-circle-xmark text-red-500 shrink-0"></i>
                    <span>Resets completed lessons ({resetConfirmState.completedCount}) in this Unit</span>
                  </div>
                  <div className="flex items-center gap-2 font-medium">
                    <i className="fa-solid fa-circle-xmark text-red-500 shrink-0"></i>
                    <span>Clears challenge submissions for this Unit</span>
                  </div>
                  <div className="flex items-center gap-2 font-medium">
                    <i className="fa-solid fa-circle-xmark text-red-500 shrink-0"></i>
                    <span>Leaves other Units unchanged</span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setResetConfirmState({ isOpen: false, student: null, courseId: '', courseTitle: '', moduleId: '', moduleTitle: '', completedCount: 0 })}
                    disabled={isResettingCourse}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmResetCourseProgress}
                    disabled={isResettingCourse}
                    className="px-5 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    {isResettingCourse ? (
                      <>
                        <i className="fa-solid fa-spinner fa-spin"></i>
                        Resetting...
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-rotate-left"></i>
                        Confirm Reset
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* MODAL 2: CODE INSPECTOR DRAWER/POPUP                           */}
          {/* ============================================================== */}
          {inspectedSubmission && (
            <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="bg-slate-900 rounded-2xl max-w-2xl w-full border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-200">
                <div className="p-4 bg-slate-800 border-b border-slate-700 flex items-center justify-between text-white">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
                      <i className="fa-solid fa-code"></i>
                    </div>
                    <div>
                      <h3 className="font-bold text-sm text-white">
                        {inspectedSubmission.problemTitle || inspectedSubmission.problemId}
                      </h3>
                      <div className="text-[11px] text-slate-400 font-mono flex items-center gap-2">
                        <span className="uppercase font-bold text-bitwise-400">{inspectedSubmission.language}</span>
                        <span>•</span>
                        <span>{inspectedSubmission.timestamp}</span>
                        <span>•</span>
                        <span className="text-emerald-400 font-bold">{inspectedSubmission.status}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={() => setInspectedSubmission(null)}
                    className="w-7 h-7 rounded-full bg-slate-700 hover:bg-slate-600 text-slate-300 flex items-center justify-center text-xs"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>

                {/* Code Viewer Body */}
                <div className="flex-1 p-4 bg-slate-950 overflow-auto font-mono text-xs">
                  <pre className="text-slate-100 whitespace-pre leading-relaxed selection:bg-bitwise-600">
                    {inspectedSubmission.code || '// No code recorded in this submission'}
                  </pre>
                </div>

                {/* Footer */}
                <div className="p-3 bg-slate-800 border-t border-slate-700 flex justify-between items-center text-xs">
                  <span className="text-slate-400">
                    Tests: <strong className="text-white">{inspectedSubmission.passedTests}/{inspectedSubmission.totalTests} passed</strong>
                  </span>
                  <button
                    onClick={() => setInspectedSubmission(null)}
                    className="px-4 py-1.5 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-lg text-xs"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* MODAL 3: PROBLEM & TEST CASE STUDIO & SANDBOX RUNNER           */}
          {/* ============================================================== */}
          {problemModalState.isOpen && problemModalState.lesson && (
            <AdminProblemEditorModal
              isOpen={problemModalState.isOpen}
              lesson={problemModalState.lesson}
              moduleIndex={problemModalState.moduleIndex}
              lessonIndex={problemModalState.lessonIndex}
              courseTitle={problemModalState.courseTitle}
              moduleTitle={problemModalState.moduleTitle}
              readOnly={isInstructor}
              onSave={(updatedLesson, mIdx, lIdx) => {
                if (isInstructor) return;
                if (editingCourse && mIdx >= 0 && lIdx >= 0) {
                  const updatedModules = [...editingCourse.modules];
                  updatedModules[mIdx].lessons[lIdx] = updatedLesson;
                  setEditingCourse({
                    ...editingCourse,
                    modules: updatedModules
                  });
                }
                setProblemModalState({
                  isOpen: false,
                  lesson: null,
                  moduleIndex: -1,
                  lessonIndex: -1,
                  courseTitle: '',
                  moduleTitle: ''
                });
              }}
              onClose={() => {
                setProblemModalState({
                  isOpen: false,
                  lesson: null,
                  moduleIndex: -1,
                  lessonIndex: -1,
                  courseTitle: '',
                  moduleTitle: ''
                });
              }}
            />
          )}

          {/* ============================================================== */}
          {/* MODAL 4: ASSIGN COURSE TO INSTRUCTOR (ADMIN ONLY)              */}
          {/* ============================================================== */}
          {assignModalCourse && !isInstructor && (
            <AssignCourseModal
              isOpen={!!assignModalCourse}
              course={assignModalCourse}
              onClose={() => setAssignModalCourse(null)}
              onUpdatedCourses={onUpdateCourses}
              onAssign={handleAssignInstructorToCourse}
            />
          )}
        </div>
      </div>
      {showChangePassword && currentUser?.role === 'admin' && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleAdminPasswordChange} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Change Admin Password</h2>
                <p className="mt-1 text-xs text-slate-500">Verify your current password before setting a new one.</p>
              </div>
              <button type="button" onClick={closeChangePasswordModal} className="text-slate-400 hover:text-slate-700" aria-label="Close">
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div className="space-y-3">
              <label className="block text-xs font-bold text-slate-700">
                Current password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={event => setCurrentPassword(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal outline-none focus:border-bitwise-500 focus:ring-2 focus:ring-bitwise-100"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                New password
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={event => setNewPassword(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal outline-none focus:border-bitwise-500 focus:ring-2 focus:ring-bitwise-100"
                />
              </label>
              <label className="block text-xs font-bold text-slate-700">
                Confirm new password
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={confirmNewPassword}
                  onChange={event => setConfirmNewPassword(event.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal outline-none focus:border-bitwise-500 focus:ring-2 focus:ring-bitwise-100"
                />
              </label>
            </div>
            {passwordChangeError && (
              <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {passwordChangeError}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={closeChangePasswordModal} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={isChangingPassword} className="rounded-lg bg-bitwise-600 px-4 py-2 text-xs font-bold text-white hover:bg-bitwise-700 disabled:opacity-50">
                {isChangingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}
      <Judge0SettingsModal
        isOpen={showJudge0Settings}
        onClose={() => setShowJudge0Settings(false)}
      />
    </div>
  );
};

export default AdminDashboard;