export enum ViewState {
  HOME = 'HOME',
  COURSES = 'COURSES',
  PLAYGROUND = 'PLAYGROUND',
  PROGRESS = 'PROGRESS',
  PRACTICE = 'PRACTICE',
  ABOUT = 'ABOUT',
  AUTH = 'AUTH',
  ADMIN = 'ADMIN',
  INSTRUCTOR = 'INSTRUCTOR',
  ISSUES = 'ISSUES'
}

export type SupportedLanguage = 'en' | 'ta' | 'te' | 'hi' | 'es' | 'fr';

export interface CourseInstructorAssignment {
  courseId: string;
  instructorId: string;
  instructorEmail?: string;
  assignedAt: string;
}

export interface User {
  username: string;
  role: 'student' | 'admin' | 'instructor';
  email?: string;
  uid?: string;
  assignedCourseIds?: string[];
  courseInstructorAssignments?: CourseInstructorAssignment[];
  regNo?: string;
  dob?: string;
  section?: string;
  dept?: string;
  year?: string;
  moduleDeadlineOverrides?: Record<string, Record<string, string>>;
  scheduledCodingTests?: Record<string, CourseCodingTestSchedule>;
}

export interface StudentProfile {
  uid: string;
  displayName: string;
  dept?: string;
  section?: string;
  regNo?: string;
  role: 'student';
}

export interface InstructorAccount {
  uid: string;
  email: string;
  name: string;
  password?: string;
  assignedCourseIds: string[];
  createdAt?: string;
}

export interface TestCase {
  id: string;
  input: string;
  expectedOutput: string;
  isHidden?: boolean;
  explanation?: string;
}

export interface ProblemMetadata {
  difficulty?: 'Easy' | 'Medium' | 'Hard';
  points?: number;
  testCases: TestCase[];
  starterTemplates?: Record<string, string>;
  solutionCode?: Record<string, string>;
  constraints?: string[];
  examples?: { input: string; output: string; explanation?: string }[];
  hints?: string[];
  acceptanceRate?: string;
}

export interface CreativeChallengeMetadata {
  prompt?: string;
  points?: number;
  expectedElements?: string[];
  requiredNodes?: string[];
  mcqMode?: 'practice' | 'test';
  mcqQuestions?: MCQQuestion[];
}

export interface MCQOption {
  id: string;
  text: string;
}

export interface MCQQuestion {
  id: string;
  question: string;
  options: MCQOption[];
  correctOptionId: string;
  explanation: string;
  points?: number;
}

export interface Lesson {
  id: string;
  title: string;
  duration: string;
  type: 'video' | 'article' | 'problem' | 'algorithm' | 'pseudocode' | 'flowchart' | 'mcq';
  isPractice?: boolean;
  isPro?: boolean;
  deadlineDate?: string;
  deadlineTimeZone?: string;
  content?: string;
  codeSnippet?: string;
  language?: string;
  problem?: ProblemMetadata;
  challenge?: CreativeChallengeMetadata;
}

export interface Module {
  id: string;
  title: string;
  lessons: Lesson[];
  startDate?: string;
  endDate?: string;
  unlockedForAllStudents?: boolean;
}

export interface CourseCodingTestDefinition {
  id: string;
  title: string;
  date?: string;
  problemId?: string;
  problemIds?: string[];
  enabled?: boolean;
}

export interface CourseCodingTestSchedule {
  codingTest1Date?: string;
  codingTest2Date?: string;
  codingTest1ProblemId?: string;
  codingTest2ProblemId?: string;
  tests?: CourseCodingTestDefinition[];
}

export interface Course {
  id: string;
  title: string;
  description: string;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  thumbnail: string;
  modules: Module[];
  tags: string[];
  isLive?: boolean; // Flag for Live courses
  isPro?: boolean; // Flag for Paid/Pro courses
  assignedInstructors?: { uid: string; email: string; name: string }[];
  assignedInstructorEmail?: string;
  assignedInstructorName?: string;
  assignedInstructorId?: string;
  codingTestSchedule?: CourseCodingTestSchedule;
  practiceProblems?: PracticeProblem[];
}

export interface PracticeProblem extends Lesson {
  type: 'problem';
  isPractice: true;
  topic: string;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  timestamp: Date;
}

export interface TestCaseResult {
  testCaseId: string;
  input: string;
  expectedOutput: string;
  actualOutput: string;
  passed: boolean;
  error?: string;
  time?: string;
  memory?: string;
  isHidden?: boolean;
  statusDescription?: string;
}

export interface CourseProgressDetail {
  courseId: string;
  courseTitle: string;
  level: string;
  progressPercentage: number;
  completedLessons: number;
  totalLessons: number;
  problemsSolved: number;
  totalProblems: number;
  isCompleted: boolean;
  isEnrolled: boolean;
}

export interface CourseInternalAssessment {
  learningScore: number;
  efficiencyScore: number;
  deadlinePenaltyPercent: number;
  codingTest1Enabled: boolean;
  codingTest1Marks: number;
  codingTest2Enabled: boolean;
  codingTest2Marks: number;
  codingTest1Date?: string;
  codingTest2Date?: string;
  totalInternalMarks: number;
  pythonRubric?: {
    unit3To13Score: number;
    unit4To7Score: number;
    unit5To7Score: number;
    accuracyScore: number;
    executionTimeScore: number;
    deadlineScore: number;
    unit3Solved?: number;
    unit3Available?: number;
    unit4Solved?: number;
    unit4Available?: number;
    unit5Solved?: number;
    unit5Available?: number;
    classStrength?: number;
    classLabel?: '60+' | '30+' | 'Under 30';
  };
}

export type ProctorStatus = 'CLEAN' | 'WARNING' | 'FLAGGED' | 'EXCUSED';

export interface ProctorLogEntry {
  id: string;
  timestamp: string;
  type: 'tab_switch' | 'focus_loss' | 'exit_attempt' | 'admin_mark';
  details?: string;
  problemTitle?: string;
}

export interface SubmissionRecord {
  id: string;
  userId?: string;
  username?: string;
  problemId: string;
  problemTitle: string;
  courseId: string;
  courseTitle?: string;
  language: string;
  code: string;
  status: 'ACCEPTED' | 'WRONG_ANSWER' | 'COMPILE_ERROR' | 'RUNTIME_ERROR' | 'TIME_LIMIT_EXCEEDED';
  passedTests: number;
  totalTests: number;
  executionTime?: string;
  memory?: string;
  timestamp: string;
  testResults?: TestCaseResult[];
  tabSwitchesDuringTest?: number;
  proctorFlag?: ProctorStatus;
  proctorNote?: string;
  isPractice?: boolean;
}

export interface UserProgress {
  completedLessonIds: string[];
  unlockedLessonIds: string[];
  submissions: SubmissionRecord[];
  creativeSubmissions?: CreativeChallengeSubmission[];
  redoCreativeChallengeLessonIds?: string[];
  xp: number;
  streakDays: number;
  lastActiveDate: string;
  tabSwitchCount?: number;
  focusLossCount?: number;
  testExitAttempts?: number;
  proctorStatus?: ProctorStatus;
  proctorNotes?: string;
  proctorReviewedAt?: string;
  proctorReviewedBy?: string;
  updatedAt?: string;
}

export interface CreativeChallengeSubmission {
  id: string;
  lessonId: string;
  lessonTitle: string;
  courseId: string;
  courseTitle?: string;
  challengeType: 'algorithm' | 'pseudocode' | 'flowchart' | 'mcq';
  answerText?: string;
  flowNodes?: CreativeFlowNode[];
  mcqAnswers?: Record<string, string>;
  mcqQuestions?: MCQQuestion[];
  mcqMode?: 'practice' | 'test';
  mcqCorrectCount?: number;
  mcqTotalQuestions?: number;
  mcqScorePercent?: number;
  tabSwitchesDuringTest?: number;
  fullscreenExitsDuringTest?: number;
  splitScreenDetectionsDuringTest?: number;
  points: number;
  submittedAt: string;
  status: 'SUBMITTED' | 'REVIEWED';
  instructorScore?: number;
  instructorFeedback?: string;
}

export interface CreativeFlowBranchStep {
  id: string;
  text: string;
}

export interface CreativeFlowNode {
  id: string;
  type: string;
  text: string;
  branches?: {
    yes: CreativeFlowBranchStep[];
    no: CreativeFlowBranchStep[];
  };
}

export interface Judge0Config {
  apiUrl: string;
  apiKey?: string;
  useRapidApi: boolean;
  mode: 'judge0-free' | 'judge0-custom' | 'ai-fallback';
}