import { Course, CourseInternalAssessment } from '../types';
import { StudentOverview } from './firebase';

const getCalculatedInternalAssessment = (
  student: StudentOverview,
  courseId: string,
  catalogCourse?: Course,
  allStudents: StudentOverview[] = []
): CourseInternalAssessment => {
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
      catalogCourse?.modules?.find(module => module.id === fallbackId) ||
      catalogCourse?.modules?.find(module => new RegExp(`\\bUNIT\\s+${unitNumber}\\b`, 'i').test(module.title));

    const unit3Problems = (findPythonUnitModule('III', 'py-mod3')?.lessons || [])
      .filter(lesson => lesson.type === 'problem');
    const unit4Problems = (findPythonUnitModule('IV', 'py-mod4')?.lessons || [])
      .filter(lesson => lesson.type === 'problem');
    const unit5Problems = (findPythonUnitModule('V', 'py-mod5')?.lessons || [])
      .filter(lesson => lesson.type === 'problem');
    const acceptedSubmissions = (student.submissions || []).filter(submission =>
      submission.courseId === courseId && submission.status === 'ACCEPTED' && !submission.isPractice
    );
    const completedProblemIds = new Set(student.completedLessonIds || []);
    const countCompleted = (problems: typeof unit3Problems) => problems.filter(problem => completedProblemIds.has(problem.id)).length;

    const unit3To13Score = challengeScale25(countCompleted(unit3Problems), unit3Problems.length);
    const challengeScale20 = (completed: number, available: number): number => {
      if (available <= 0 || completed <= 0) return 0;
      if (completed >= available) return 20;
      if (completed >= 6) return 18;
      if (completed >= 4) return 15;
      if (completed >= 2) return 10;
      return 7;
    };
    const unit4To7Score = challengeScale20(countCompleted(unit4Problems), unit4Problems.length);
    const unit5To7Score = challengeScale20(countCompleted(unit5Problems), unit5Problems.length);
    const completedUnit3To5Count = countCompleted(unit3Problems) + countCompleted(unit4Problems) + countCompleted(unit5Problems);

    const normalizeIdentity = (value?: string) => (value || '').trim().toLowerCase();
    const classStrength = allStudents.filter(candidate => {
      if (candidate.role !== 'student') return false;
      if (normalizeIdentity(candidate.dept) !== normalizeIdentity(student.dept)) return false;
      if (normalizeIdentity(candidate.section) !== normalizeIdentity(student.section)) return false;
      if (normalizeIdentity(candidate.year) !== normalizeIdentity(student.year)) return false;
      return true;
    }).length;
    const effectiveStrength = classStrength > 0 ? classStrength : 1;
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

    const classStudents = allStudents.filter(candidate => {
      if (candidate.role !== 'student') return false;
      if (normalizeIdentity(candidate.dept) !== normalizeIdentity(student.dept)) return false;
      if (normalizeIdentity(candidate.section) !== normalizeIdentity(student.section)) return false;
      if (normalizeIdentity(candidate.year) !== normalizeIdentity(student.year)) return false;
      return true;
    });

    const accuracySorted = [...classStudents].sort((first, second) => {
      const firstCount = getWrongSubmissionCount(first);
      const secondCount = getWrongSubmissionCount(second);
      if (firstCount !== secondCount) return firstCount - secondCount;
      return (first.regNo || first.displayName).localeCompare(second.regNo || second.displayName);
    });
    const accuracyIndex = accuracySorted.findIndex(candidate => candidate.uid === student.uid);
    const accuracyRank = accuracyIndex >= 0 ? accuracyIndex + 1 : effectiveStrength;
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
      return value.toLowerCase().includes('ms') ? parsed / 1000 : parsed;
    };
    const executionTimes = acceptedSubmissions
      .map(submission => parseExecutionSeconds(submission.executionTime))
      .filter((value): value is number => value !== null);
    const fastestExecutionTime = executionTimes.length > 0 ? Math.min(...executionTimes) : null;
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
        unit3Solved: countCompleted(unit3Problems),
        unit3Available: unit3Problems.length,
        unit4Solved: countCompleted(unit4Problems),
        unit4Available: unit4Problems.length,
        unit5Solved: countCompleted(unit5Problems),
        unit5Available: unit5Problems.length
      }
    };
  }

  const courseModules = catalogCourse?.modules || [];
  const totalLessons = courseModules.reduce((sum, module) => sum + (module.lessons?.length || 0), 0);
  const completedLessons = courseModules.reduce((sum, module) => {
    return sum + module.lessons.filter(lesson => student.completedLessonIds.includes(lesson.id)).length;
  }, 0);
  const totalProblems = courseModules.reduce((sum, module) => sum + module.lessons.filter(lesson => lesson.type === 'problem').length, 0);
  const acceptedSubmissions = (student.submissions || []).filter(sub => sub.courseId === courseId && sub.status === 'ACCEPTED' && !sub.isPractice).length;

  const penaltyModules = courseModules.filter(module => {
    const originalDeadline = module.endDate;
    if (!originalDeadline) return false;
    const extendedDeadline = student.moduleDeadlineOverrides?.[courseId]?.[module.id];
    if (extendedDeadline && new Date(extendedDeadline) > new Date(originalDeadline)) return true;
    return new Date(originalDeadline) < new Date() && !extendedDeadline;
  });
  const deadlinePenaltyPercent = penaltyModules.length > 0 ? Math.min(10, penaltyModules.length * 10) : 0;

  const learningScore = totalLessons > 0 ? Math.min(25, Math.round((completedLessons / totalLessons) * 25)) : 0;
  const efficiencyScore = totalProblems > 0 ? Math.min(25, Math.round((acceptedSubmissions / totalProblems) * 25)) : 0;
  const codingTest1Marks = existing.codingTest1Enabled ? (existing.codingTest1Marks || 0) : 0;
  const codingTest2Marks = existing.codingTest2Enabled ? (existing.codingTest2Marks || 0) : 0;
  const rawScore = learningScore + efficiencyScore + codingTest1Marks + codingTest2Marks;
  const totalInternalMarks = Math.max(0, Math.min(100, Math.round(rawScore * (1 - (deadlinePenaltyPercent / 100)))));

  return {
    learningScore,
    efficiencyScore,
    deadlinePenaltyPercent,
    codingTest1Enabled: !!existing.codingTest1Enabled,
    codingTest1Marks: Math.min(25, codingTest1Marks),
    codingTest2Enabled: !!existing.codingTest2Enabled,
    codingTest2Marks: Math.min(25, codingTest2Marks),
    totalInternalMarks
  };
};

/**
 * Escapes XML special characters
 */
const escapeXml = (unsafe: any): string => {
  if (unsafe === null || unsafe === undefined) return '';
  const str = String(unsafe);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

/**
 * Triggers a file download in the browser
 */
const downloadFile = (content: string, filename: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/**
 * Generates and downloads a multi-sheet Microsoft Excel Spreadsheet (.xls / XML)
 * Compatible with Excel, Google Sheets, LibreOffice, and Numbers
 */
export const exportStudentsToExcel = (
  students: StudentOverview[],
  catalogCourses: Course[],
  filename: string = `Bitwise_Student_Progress_${new Date().toISOString().split('T')[0]}.xls`,
  options: { courseId?: string; moduleId?: string; includeInternalMarks?: boolean } = {}
) => {
  const includeInternalMarks = options.includeInternalMarks !== false;
  const dateStr = new Date().toLocaleString();
  const selectedCourse = options.courseId
    ? catalogCourses.find(course => course.id === options.courseId)
    : undefined;
  const selectedModules = selectedCourse
    ? selectedCourse.modules.filter(module => !options.moduleId || module.id === options.moduleId)
    : [];
  const selectedLessonIds = new Set(selectedModules.flatMap(module => module.lessons.map(lesson => lesson.id)));
  const getStudentCourses = (student: StudentOverview) =>
    (student.enrolledCourses || []).filter(courseProgress =>
      !options.courseId || courseProgress.courseId === options.courseId
    );

  // 1. Build XML Spreadsheet Workbook
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Title>Bitwise LMS - Student Progress Report</Title>
  <Author>Bitwise Academy Admin</Author>
  <Created>${new Date().toISOString()}</Created>
 </DocumentProperties>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Borders/>
   <Font ss:FontName="Calibri" x:Family="Swiss" ss:Size="11" ss:Color="#1E293B"/>
   <Interior/>
   <NumberFormat/>
   <Protection/>
  </Style>
  <Style ss:ID="TitleStyle">
   <Font ss:FontName="Calibri" ss:Size="16" ss:Bold="1" ss:Color="#0F172A"/>
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="SubtitleStyle">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Italic="1" ss:Color="#64748B"/>
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="HeaderStyle">
   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0284C7" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0369A1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0369A1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0369A1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0369A1"/>
   </Borders>
  </Style>
  <Style ss:ID="SubHeaderStyle">
   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#334155" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="DataCell">
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="DataCellCenter">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="BadgeGreen">
   <Font ss:FontName="Calibri" ss:Bold="1" ss:Color="#15803D"/>
   <Interior ss:Color="#DCFCE7" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="BadgeBlue">
   <Font ss:FontName="Calibri" ss:Bold="1" ss:Color="#0369A1"/>
   <Interior ss:Color="#E0F2FE" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="BadgeAmber">
   <Font ss:FontName="Calibri" ss:Bold="1" ss:Color="#B45309"/>
   <Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
 </Styles>
`;

  // ==========================================
  // WORKSHEET 1: Student Overview & Master Summary
  // ==========================================
  xml += `
 <Worksheet ss:Name="Student Overview">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="160"/>
   <Column ss:Width="200"/>
   <Column ss:Width="80"/>
   <Column ss:Width="80"/>
   <Column ss:Width="90"/>
   <Column ss:Width="120"/>
   <Column ss:Width="140"/>
   <Column ss:Width="120"/>
   <Column ss:Width="110"/>
   <Column ss:Width="100"/>
   <Column ss:Width="100"/>
   <Column ss:Width="110"/>
   <Column ss:Width="120"/>
   <Column ss:Width="180"/>
   <Column ss:Width="130"/>
   
   <!-- Title Row -->
   <Row ss:Height="30">
    <Cell ss:MergeAcross="14" ss:StyleID="TitleStyle">
     <Data ss:Type="String">Bitwise Learning Academy - Student Progress Master Report</Data>
    </Cell>
   </Row>
   <Row ss:Height="18">
    <Cell ss:MergeAcross="14" ss:StyleID="SubtitleStyle">
     <Data ss:Type="String">Generated on: ${dateStr} | Total Registered Students: ${students.length}</Data>
    </Cell>
   </Row>
   <Row ss:Height="10"/>

   <!-- Table Headers -->
   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Student Name</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Email Address</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Role</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Total XP</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Streak (Days)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Completed Lessons</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Enrolled Courses Count</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Active Courses</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Submissions Count</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Tab Switches</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Focus Losses</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Exit Attempts</Data></Cell>
    ${includeInternalMarks ? `
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Internal Marks</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Learning Score</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Efficiency Score</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Deadline Penalty</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Coding Test 1</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Coding Test 2</Data></Cell>
    ` : ''}
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Proctoring Status</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Proctoring Notes / Review</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Last Active Date</Data></Cell>
   </Row>
`;

  students.forEach(s => {
    const enrolledCourses = getStudentCourses(s);
    const activeCourses = enrolledCourses.filter(c => c.completedLessons > 0);
    const activeCourseTitles = activeCourses.length > 0 
      ? activeCourses.map(c => `${c.courseTitle} (${c.completedLessons}/${c.totalLessons})`).join(', ')
      : 'None yet';
    const internalSummary = includeInternalMarks ? enrolledCourses.reduce((acc, cp) => {
      const course = catalogCourses.find(item => item.id === cp.courseId);
      const assessment = getCalculatedInternalAssessment(s, cp.courseId, course, students);
      acc.total += assessment.totalInternalMarks;
      acc.count += 1;
      acc.learning += assessment.learningScore;
      acc.efficiency += assessment.efficiencyScore;
      acc.penalty += assessment.deadlinePenaltyPercent;
      acc.ct1 += assessment.codingTest1Marks;
      acc.ct2 += assessment.codingTest2Marks;
      return acc;
    }, { total: 0, count: 0, learning: 0, efficiency: 0, penalty: 0, ct1: 0, ct2: 0 }) : null;
    const avgTotal = internalSummary && internalSummary.count > 0 ? Math.round(internalSummary.total / internalSummary.count) : 0;

    const proctorStyle = s.proctorStatus === 'FLAGGED' ? 'BadgeAmber' : s.proctorStatus === 'WARNING' ? 'BadgeAmber' : s.proctorStatus === 'EXCUSED' ? 'BadgeBlue' : 'BadgeGreen';
    const proctorReviewInfo = s.proctorNotes || (s.proctorReviewedAt ? `Reviewed ${s.proctorReviewedAt} by ${s.proctorReviewedBy || 'Admin'}` : 'Normal');

    xml += `
   <Row ss:Height="22">
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.displayName)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.email)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(s.role)}</Data></Cell>
    <Cell ss:StyleID="BadgeAmber"><Data ss:Type="Number">${s.xp || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${s.streakDays || 1}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${options.courseId
      ? (s.completedLessonIds || []).filter(lessonId => selectedLessonIds.has(lessonId)).length
      : (s.completedLessonsCount || 0)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${enrolledCourses.length}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(activeCourseTitles)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${options.courseId
      ? (s.submissions || []).filter(submission =>
          submission.courseId === options.courseId &&
          (!options.moduleId || selectedLessonIds.has(submission.problemId))
        ).length
      : (s.submissionsCount || s.submissions?.length || 0)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${s.tabSwitchCount || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${s.focusLossCount || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${s.testExitAttempts || 0}</Data></Cell>
    ${includeInternalMarks && internalSummary ? `
    <Cell ss:StyleID="BadgeBlue"><Data ss:Type="Number">${avgTotal}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${internalSummary.learning || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${internalSummary.efficiency || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${internalSummary.penalty || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${internalSummary.ct1 || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${internalSummary.ct2 || 0}</Data></Cell>
    ` : ''}
    <Cell ss:StyleID="${proctorStyle}"><Data ss:Type="String">${escapeXml(s.proctorStatus || 'CLEAN')}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(proctorReviewInfo)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(s.lastActive || 'Recent')}</Data></Cell>
   </Row>`;
  });

  xml += `
  </Table>
 </Worksheet>
`;

  // ==========================================
  // WORKSHEET 2: Per-Course Detailed Breakdown
  // ==========================================
  xml += `
 <Worksheet ss:Name="Course Progress Breakdown">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="160"/>
   <Column ss:Width="200"/>
   <Column ss:Width="240"/>
   <Column ss:Width="90"/>
   <Column ss:Width="120"/>
   <Column ss:Width="100"/>
   <Column ss:Width="100"/>
   <Column ss:Width="140"/>
   <Column ss:Width="120"/>
   <Column ss:Width="120"/>

   <!-- Title Row -->
   <Row ss:Height="28">
    <Cell ss:MergeAcross="9" ss:StyleID="TitleStyle">
     <Data ss:Type="String">Detailed Course Enrollment & Lesson Completion Status</Data>
    </Cell>
   </Row>
   <Row ss:Height="18">
    <Cell ss:MergeAcross="9" ss:StyleID="SubtitleStyle">
     <Data ss:Type="String">Complete breakdown showing how many lessons completed out of total lessons for each course.</Data>
    </Cell>
   </Row>
   <Row ss:Height="10"/>

   <!-- Table Headers -->
   <Row ss:Height="25">
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Student Name</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Student Email</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Course Title</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Level</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Completed Lessons</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Total Lessons</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Progress %</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Challenges Solved</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Total Challenges</Data></Cell>
    <Cell ss:StyleID="SubHeaderStyle"><Data ss:Type="String">Course Status</Data></Cell>
   </Row>
`;

  students.forEach(s => {
    const enrolled = getStudentCourses(s);
    enrolled.forEach(cp => {
      const selectedModule = selectedModules.find(module => module.id === options.moduleId);
      const moduleCompletedLessons = selectedModule?.lessons.filter(lesson =>
        s.completedLessonIds?.includes(lesson.id)
      ).length;
      const completedLessons = moduleCompletedLessons ?? cp.completedLessons;
      const totalLessons = selectedModule?.lessons.length ?? cp.totalLessons;
      const progressPercentage = totalLessons > 0
        ? Math.round((completedLessons / totalLessons) * 100)
        : 0;
      const moduleChallengeIds = selectedModule?.lessons
        .filter(lesson => ['problem', 'algorithm', 'pseudocode', 'flowchart', 'mcq'].includes(lesson.type))
        .map(lesson => lesson.id);
      const problemsSolved = moduleChallengeIds
        ? (s.completedLessonIds || []).filter(id => moduleChallengeIds.includes(id)).length
        : cp.problemsSolved;
      const totalProblems = moduleChallengeIds?.length ?? cp.totalProblems;
      const status = progressPercentage === 100
        ? 'Completed (100%)'
        : completedLessons > 0
        ? `In Progress (${progressPercentage}%)`
        : 'Not Started (0%)';

      const styleId = progressPercentage === 100 ? 'BadgeGreen' : completedLessons > 0 ? 'BadgeBlue' : 'DataCellCenter';

      xml += `
   <Row ss:Height="20">
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.displayName)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.email)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(cp.courseTitle)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(cp.level || 'Intermediate')}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${completedLessons}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${totalLessons}</Data></Cell>
    <Cell ss:StyleID="${styleId}"><Data ss:Type="String">${progressPercentage}%</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${problemsSolved}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${totalProblems}</Data></Cell>
    <Cell ss:StyleID="${styleId}"><Data ss:Type="String">${escapeXml(status)}</Data></Cell>
   </Row>`;
    });
  });

  xml += `
  </Table>
 </Worksheet>
`;

  if (includeInternalMarks) {
    // ==========================================
    // WORKSHEET 3: Python Internal Rubrics in the uploaded template format
    // ==========================================
    xml += `
 <Worksheet ss:Name="Python Internal Rubrics">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="120"/><Column ss:Width="180"/><Column ss:Width="170"/><Column ss:Width="100"/><Column ss:Width="170"/><Column ss:Width="100"/><Column ss:Width="170"/><Column ss:Width="100"/><Column ss:Width="120"/><Column ss:Width="120"/><Column ss:Width="140"/><Column ss:Width="130"/>

   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">REGNO</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">NAME</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 3 - NUMBER OF CHALLENGES SOLVED</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 3 MARKS(25)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 4 - NUMBER OF CHALLENGES SOLVED</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 4 MARKS(20)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 5 - NUMBER OF CHALLENGES SOLVED</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">UNIT 5 MARKS(20)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">DEADLINE(5)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">ACCURACY(20)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">EXECUTION TIME(10)</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">TOTAL MARKS(100)</Data></Cell>
   </Row>
`;

  students.forEach(s => {
    const enrolled = getStudentCourses(s);
    enrolled.forEach(cp => {
      if (cp.courseId !== 'python-programming') return;
      const course = catalogCourses.find(item => item.id === cp.courseId);
      const assessment = getCalculatedInternalAssessment(s, cp.courseId, course, students);
      const rubric = assessment.pythonRubric;
      xml += `
   <Row ss:Height="20">
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.regNo)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.displayName)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit3Solved || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit3To13Score || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit4Solved || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit4To7Score || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit5Solved || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.unit5To7Score || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.deadlineScore ?? 5}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.accuracyScore || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${rubric?.executionTimeScore || 0}</Data></Cell>
    <Cell ss:StyleID="BadgeBlue"><Data ss:Type="Number">${assessment.totalInternalMarks}</Data></Cell>
   </Row>`;
    });
  });

  xml += `
  </Table>
 </Worksheet>
`;
  }

  // ==========================================
  // WORKSHEET 4: Submissions & Judge0 Results Log
  // ==========================================
  xml += `
 <Worksheet ss:Name="Submissions Log">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="120"/>
   <Column ss:Width="160"/>
   <Column ss:Width="180"/>
   <Column ss:Width="200"/>
   <Column ss:Width="180"/>
   <Column ss:Width="100"/>
   <Column ss:Width="120"/>
   <Column ss:Width="110"/>
   <Column ss:Width="110"/>
   <Column ss:Width="130"/>
   <Column ss:Width="140"/>

   <Row ss:Height="25">
    <Cell ss:MergeAcross="10" ss:StyleID="TitleStyle">
     <Data ss:Type="String">Judge0 Code Submissions & Test Results Log (With Proctoring Audit)</Data>
    </Cell>
   </Row>
   <Row ss:Height="10"/>

   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Submission ID</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Student Name</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Student Email</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Problem Title</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Course Title</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Language</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Status</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Tests Passed</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Execution Time</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Tab Switches in Test</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Timestamp</Data></Cell>
   </Row>
`;

  let subCount = 0;
  students.forEach(s => {
    (s.submissions || [])
      .filter(sub =>
        (!options.courseId || sub.courseId === options.courseId) &&
        (!options.moduleId || selectedLessonIds.has(sub.problemId))
      )
      .forEach(sub => {
      subCount++;
      const statusStyle = sub.status === 'ACCEPTED' ? 'BadgeGreen' : 'BadgeAmber';
      const switchStyle = (sub.tabSwitchesDuringTest || 0) > 0 ? 'BadgeAmber' : 'DataCellCenter';

      xml += `
   <Row ss:Height="20">
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(sub.id)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.displayName)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(s.email)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(sub.problemTitle)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(sub.courseTitle || 'Comprehensive DSA')}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(sub.language.toUpperCase())}</Data></Cell>
    <Cell ss:StyleID="${statusStyle}"><Data ss:Type="String">${escapeXml(sub.status)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${sub.passedTests}/${sub.totalTests}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(sub.executionTime || '0.04s')}</Data></Cell>
    <Cell ss:StyleID="${switchStyle}"><Data ss:Type="Number">${sub.tabSwitchesDuringTest || 0}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(sub.timestamp)}</Data></Cell>
   </Row>`;
    });
  });

  if (subCount === 0) {
    xml += `
   <Row ss:Height="25">
    <Cell ss:MergeAcross="10" ss:StyleID="DataCellCenter">
     <Data ss:Type="String">No submissions recorded yet.</Data>
    </Cell>
   </Row>`;
  }

  xml += `
  </Table>
 </Worksheet>
`;

  if (selectedCourse) {
    xml += `
 <Worksheet ss:Name="Unit Lesson Details">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="180"/><Column ss:Width="220"/><Column ss:Width="220"/>
   <Column ss:Width="220"/><Column ss:Width="100"/><Column ss:Width="100"/>
   <Column ss:Width="120"/><Column ss:Width="120"/><Column ss:Width="260"/>
   <Column ss:Width="120"/><Column ss:Width="110"/><Column ss:Width="120"/>
   <Row ss:Height="28">
    <Cell ss:MergeAcross="11" ss:StyleID="TitleStyle">
     <Data ss:Type="String">Unit-by-Unit Lesson Completion Details</Data>
    </Cell>
   </Row>
   <Row ss:Height="18">
    <Cell ss:MergeAcross="11" ss:StyleID="SubtitleStyle">
     <Data ss:Type="String">${escapeXml(selectedCourse.title)}${options.moduleId ? ` | ${escapeXml(selectedModules[0]?.title || '')}` : ' | All units'} | ${students.length} filtered students</Data>
    </Cell>
   </Row>
   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Student Name</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Email</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Course</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Unit</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Completed</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Total Lessons</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Challenges Completed</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Total Challenges</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Lesson</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Lesson Type</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Status</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Deadline</Data></Cell>
   </Row>`;

    students.forEach(student => {
      selectedModules.forEach(module => {
        const completedLessons = module.lessons.filter(lesson =>
          student.completedLessonIds?.includes(lesson.id)
        );
        const isChallenge = (lessonType: string) =>
          ['problem', 'algorithm', 'pseudocode', 'flowchart', 'mcq'].includes(lessonType);
        const completedChallenges = completedLessons.filter(lesson => isChallenge(lesson.type)).length;
        const totalChallenges = module.lessons.filter(lesson => isChallenge(lesson.type)).length;
        module.lessons.forEach(lesson => {
          const completed = student.completedLessonIds?.includes(lesson.id) || false;
          xml += `
   <Row ss:Height="20">
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(student.displayName)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(student.email)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(selectedCourse.title)}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(module.title)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${completedLessons.length}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${module.lessons.length}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${completedChallenges}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${totalChallenges}</Data></Cell>
    <Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(lesson.title)}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(lesson.type)}</Data></Cell>
    <Cell ss:StyleID="${completed ? 'BadgeGreen' : 'DataCellCenter'}"><Data ss:Type="String">${completed ? 'Completed' : 'Pending'}</Data></Cell>
    <Cell ss:StyleID="DataCellCenter"><Data ss:Type="String">${escapeXml(lesson.deadlineDate || '')}</Data></Cell>
   </Row>`;
        });
      });
    });

    xml += `
  </Table>
 </Worksheet>
`;
  }

  xml += `
</Workbook>`;

  downloadFile(xml, filename, 'application/vnd.ms-excel');
};

/**
 * Generates and downloads a clean CSV file
 */
export const exportStudentsToCsv = (
  students: StudentOverview[],
  catalogCourses: Course[],
  filename: string = `Bitwise_Students_Export_${new Date().toISOString().split('T')[0]}.csv`,
  options: { courseId?: string; moduleId?: string; includeInternalMarks?: boolean } = {}
) => {
  const includeInternalMarks = options.includeInternalMarks !== false;
  const headers = [
    'Student Name',
    'Email Address',
    'Role',
    'Total XP',
    'Streak (Days)',
    'Completed Lessons',
    'Enrolled Courses Count',
    'Course Details (Title: Completed/Total - %)',
    'Selected Unit',
    'Unit Lessons Completed',
    'Unit Total Lessons',
    'Completed Lesson Names',
    'Submissions Count',
    'Tab Switches',
    'Focus Losses',
    'Exit Attempts',
    ...(includeInternalMarks ? [
      'Internal Total',
      'Learning Score',
      'Efficiency Score',
      'Deadline Penalty',
      'Coding Test 1 Marks',
      'Coding Test 2 Marks'
    ] : []),
    'Proctoring Status',
    'Proctoring Review / Notes',
    'Last Active'
  ];

  const escapeCsv = (str: string) => `"${str.replace(/"/g, '""')}"`;

  const selectedCourse = options.courseId
    ? catalogCourses.find(course => course.id === options.courseId)
    : undefined;
  const selectedModule = selectedCourse?.modules.find(module => module.id === options.moduleId);
  const scopedLessonIds = selectedModule
    ? new Set(selectedModule.lessons.map(lesson => lesson.id))
    : selectedCourse
      ? new Set(selectedCourse.modules.flatMap(module => module.lessons.map(lesson => lesson.id)))
      : undefined;
  const rows = students.map(s => {
    const enrolled = (s.enrolledCourses || []).filter(courseProgress =>
      !options.courseId || courseProgress.courseId === options.courseId
    );
    const unitCompletedLessons = selectedModule?.lessons.filter(lesson =>
      s.completedLessonIds?.includes(lesson.id)
    ) || [];
    const courseDetails = selectedModule
      ? `${selectedCourse?.title} / ${selectedModule.title}: ${unitCompletedLessons.length}/${selectedModule.lessons.length} (${selectedModule.lessons.length > 0 ? Math.round((unitCompletedLessons.length / selectedModule.lessons.length) * 100) : 0}%)`
      : enrolled
          .map(c => `${c.courseTitle}: ${c.completedLessons}/${c.totalLessons} (${c.progressPercentage}%)`)
          .join(' | ');
    const internalSummary = includeInternalMarks ? enrolled.reduce((acc, cp) => {
      const course = catalogCourses.find(item => item.id === cp.courseId);
      const assessment = getCalculatedInternalAssessment(s, cp.courseId, course, students);
      acc.total += assessment.totalInternalMarks;
      acc.learning += assessment.learningScore;
      acc.efficiency += assessment.efficiencyScore;
      acc.penalty += assessment.deadlinePenaltyPercent;
      acc.ct1 += assessment.codingTest1Marks;
      acc.ct2 += assessment.codingTest2Marks;
      return acc;
    }, { total: 0, learning: 0, efficiency: 0, penalty: 0, ct1: 0, ct2: 0 }) : null;

    const proctorReviewInfo = s.proctorNotes || (s.proctorReviewedAt ? `Reviewed ${s.proctorReviewedAt} by ${s.proctorReviewedBy || 'Admin'}` : 'Normal');

    return [
      escapeCsv(s.displayName),
      escapeCsv(s.email),
      escapeCsv(s.role),
      s.xp || 0,
      s.streakDays || 1,
      scopedLessonIds
        ? (s.completedLessonIds || []).filter(lessonId => scopedLessonIds.has(lessonId)).length
        : (s.completedLessonsCount || 0),
      enrolled.length,
      escapeCsv(courseDetails),
      escapeCsv(selectedModule?.title || ''),
      selectedModule ? unitCompletedLessons.length : '',
      selectedModule?.lessons.length ?? '',
      escapeCsv(unitCompletedLessons.map(lesson => lesson.title).join(' | ')),
      options.courseId
        ? (s.submissions || []).filter(submission =>
            submission.courseId === options.courseId &&
            (!options.moduleId || scopedLessonIds?.has(submission.problemId))
          ).length
        : (s.submissionsCount || s.submissions?.length || 0),
      s.tabSwitchCount || 0,
      s.focusLossCount || 0,
      s.testExitAttempts || 0,
      ...(internalSummary ? [
        internalSummary.total,
        internalSummary.learning,
        internalSummary.efficiency,
        internalSummary.penalty,
        internalSummary.ct1,
        internalSummary.ct2
      ] : []),
      escapeCsv(s.proctorStatus || 'CLEAN'),
      escapeCsv(proctorReviewInfo),
      escapeCsv(s.lastActive || 'Recent')
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
};

export const exportInstructorProgressToExcel = (
  instructors: StudentOverview[],
  filename: string = `Bitwise_Instructor_Progress_${new Date().toISOString().split('T')[0]}.xls`
) => {
  const textCell = (value: unknown) =>
    `<Cell ss:StyleID="DataCell"><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`;
  const numberCell = (value: number) =>
    `<Cell ss:StyleID="DataCellCenter"><Data ss:Type="Number">${Number.isFinite(value) ? value : 0}</Data></Cell>`;
  const courseProgress = instructors.flatMap(instructor =>
    (instructor.enrolledCourses || [])
      .filter(course => course.isEnrolled)
      .map(course => ({ instructor, course }))
  );

  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Title>Bitwise LMS - Instructor Progress Report</Title>
  <Author>Bitwise Academy Admin</Author>
  <Created>${new Date().toISOString()}</Created>
 </DocumentProperties>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="11" ss:Color="#1E293B"/>
  </Style>
  <Style ss:ID="TitleStyle">
   <Font ss:FontName="Calibri" ss:Size="16" ss:Bold="1" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="HeaderStyle">
   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#7C3AED" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
  </Style>
  <Style ss:ID="DataCell">
   <Alignment ss:Vertical="Center"/>
  </Style>
  <Style ss:ID="DataCellCenter">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Instructor Summary">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="180"/><Column ss:Width="220"/><Column ss:Width="100"/>
   <Column ss:Width="110"/><Column ss:Width="130"/><Column ss:Width="120"/>
   <Column ss:Width="120"/><Column ss:Width="120"/><Column ss:Width="240"/>
   <Row ss:Height="30"><Cell ss:MergeAcross="8" ss:StyleID="TitleStyle"><Data ss:Type="String">Instructor Progress Summary</Data></Cell></Row>
   <Row ss:Height="18"><Cell ss:MergeAcross="8"><Data ss:Type="String">Generated ${escapeXml(new Date().toLocaleString())} | ${instructors.length} instructors</Data></Cell></Row>
   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Instructor</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Email</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Lessons Completed</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Code Submissions</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Creative Submissions</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Tab Switches</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Focus Losses</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Exit Attempts</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Assigned Courses</Data></Cell>
   </Row>`;

  instructors.forEach(instructor => {
    const assignedCourses = (instructor.enrolledCourses || [])
      .filter(course => course.isEnrolled)
      .map(course => course.courseTitle)
      .join(', ');
    xml += `<Row>
     ${textCell(instructor.displayName)}
     ${textCell(instructor.email)}
     ${numberCell(instructor.completedLessonsCount)}
     ${numberCell(instructor.submissionsCount)}
     ${numberCell(instructor.creativeSubmissions?.length || 0)}
     ${numberCell(instructor.tabSwitchCount)}
     ${numberCell(instructor.focusLossCount)}
     ${numberCell(instructor.testExitAttempts)}
     ${textCell(assignedCourses)}
    </Row>`;
  });

  xml += `
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Course Progress">
  <Table ss:DefaultRowHeight="20">
   <Column ss:Width="180"/><Column ss:Width="220"/><Column ss:Width="260"/>
   <Column ss:Width="110"/><Column ss:Width="100"/><Column ss:Width="100"/>
   <Column ss:Width="120"/><Column ss:Width="110"/><Column ss:Width="150"/>
   <Row ss:Height="25">
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Instructor</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Email</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Course</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Lessons Completed</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Total Lessons</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Progress %</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Challenges Solved</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Total Challenges</Data></Cell>
    <Cell ss:StyleID="HeaderStyle"><Data ss:Type="String">Course Status</Data></Cell>
   </Row>`;

  courseProgress.forEach(({ instructor, course }) => {
    const status = course.isCompleted
      ? 'Completed'
      : course.completedLessons > 0
        ? 'In Progress'
        : 'Not Started';
    xml += `<Row>
     ${textCell(instructor.displayName)}
     ${textCell(instructor.email)}
     ${textCell(course.courseTitle)}
     ${numberCell(course.completedLessons)}
     ${numberCell(course.totalLessons)}
     ${numberCell(course.progressPercentage)}
     ${numberCell(course.problemsSolved)}
     ${numberCell(course.totalProblems)}
     ${textCell(status)}
    </Row>`;
  });

  xml += `
  </Table>
 </Worksheet>
</Workbook>`;

  downloadFile(xml, filename, 'application/vnd.ms-excel');
};

export const exportPythonRubricsToExcel = (
  students: StudentOverview[],
  catalogCourses: Course[],
  filename: string = `Python_Internal_Rubrics_${new Date().toISOString().split('T')[0]}.xlsx`,
  allStudents: StudentOverview[] = students
): Promise<void> => {
  const pythonCourse = catalogCourses.find(course => course.id === 'python-programming');
  if (!pythonCourse) return Promise.resolve();

  const rows = students.flatMap(student => {
    if (!(student.enrolledCourses || []).some(course => course.courseId === 'python-programming')) return [];
    const assessment = getCalculatedInternalAssessment(student, 'python-programming', pythonCourse, allStudents);
    const rubric = assessment.pythonRubric;
    return [{
      regNo: student.regNo || '', name: student.displayName || '',
      department: student.dept || '', section: student.section || '',
      instructorNames: (student.assignedInstructors || []).map(instructor => instructor.name || ''),
      unit3Solved: rubric?.unit3Solved || 0, unit3Marks: rubric?.unit3To13Score || 0,
      unit4Solved: rubric?.unit4Solved || 0, unit4Marks: rubric?.unit4To7Score || 0,
      unit5Solved: rubric?.unit5Solved || 0, unit5Marks: rubric?.unit5To7Score || 0,
      deadline: rubric?.deadlineScore ?? 5, accuracy: rubric?.accuracyScore || 0,
      executionTime: rubric?.executionTimeScore || 0, total: assessment.totalInternalMarks
    }];
  });

  const formatHeaderValue = (values: string[]) =>
    [...new Set(values.map(value => value.trim()).filter(Boolean))].join(', ') || 'Not specified';
  const metadataRows = [
    ['Department', formatHeaderValue(rows.map(row => row.department))],
    ['Section', formatHeaderValue(rows.map(row => row.section))],
    ['Instructor', formatHeaderValue(rows.flatMap(row => row.instructorNames))]
  ];
  const headers = [
    'REGNO', 'NAME', 'UNIT 3 - NUMBER OF CHALLENGES SOLVED', 'UNIT 3 MARKS(25)',
    'UNIT 4 - NUMBER OF CHALLENGES SOLVED', 'UNIT 4 MARKS(20)',
    'UNIT 5 - NUMBER OF CHALLENGES SOLVED', 'UNIT 5 MARKS(20)',
    'DEADLINE(5)', 'ACCURACY(20)', 'EXECUTION TIME(10)', 'TOTAL MARKS(100)'
  ];
  return import('xlsx').then(XLSX => {
    const worksheet = XLSX.utils.aoa_to_sheet([
    ...metadataRows,
    [],
    headers,
    ...rows.map(row => [
      row.regNo, row.name, row.unit3Solved, row.unit3Marks,
      row.unit4Solved, row.unit4Marks, row.unit5Solved, row.unit5Marks,
      row.deadline, row.accuracy, row.executionTime, row.total
    ])
    ]);
    worksheet['!cols'] = [
      { wch: 16 }, { wch: 24 }, { wch: 42 }, { wch: 18 },
      { wch: 42 }, { wch: 18 }, { wch: 42 }, { wch: 18 },
      { wch: 14 }, { wch: 16 }, { wch: 20 }, { wch: 20 }
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Python Rubrics');
    const xlsxFilename = `${filename.replace(/\.(?:xls|xlsx)$/i, '')}.xlsx`;
    XLSX.writeFile(workbook, xlsxFilename);
  });
};
