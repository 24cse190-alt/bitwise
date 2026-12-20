import React, { useEffect, useRef, useState } from 'react';
import { Course, CreativeFlowNode, Lesson, User, UserProgress } from '../types';
import { recordProctoringInfraction, submitCreativeChallenge } from '../services/progressService';
import { saveUserProgressToFirestore } from '../services/firebase';

interface CreativeChallengeWorkspaceProps {
  lesson: Lesson;
  course: Course;
  user: User | null;
  progress: UserProgress;
  onProgressUpdate: (updatedProgress: UserProgress) => void;
  onClose?: () => void;
  isLessonAvailable?: () => boolean;
}

type FlowNode = CreativeFlowNode;
type FlowBranch = 'yes' | 'no';

const flowNodeTypes = ['Start / End', 'Process', 'Input / Output', 'Decision'];
const defaultFlowNodes: FlowNode[] = [
  { id: 'node-1', type: 'Start / End', text: 'Start' },
  { id: 'node-2', type: 'Input / Output', text: '' },
  { id: 'node-3', type: 'Decision', text: '' },
  { id: 'node-4', type: 'Start / End', text: 'End' }
];

const CreativeChallengeWorkspace: React.FC<CreativeChallengeWorkspaceProps> = ({
  lesson,
  course,
  user,
  progress,
  onProgressUpdate,
  onClose,
  isLessonAvailable = () => true
}) => {
  const isFlowchart = lesson.type === 'flowchart';
  const isAlgorithm = lesson.type === 'algorithm';
  const isMcq = lesson.type === 'mcq';
  const mcqMode = lesson.challenge?.mcqMode || 'practice';
  const isMcqTest = isMcq && mcqMode === 'test';
  const configuredMcqQuestions = lesson.challenge?.mcqQuestions || [];
  const existingMcqSubmission = progress.creativeSubmissions?.find(
    submission => submission.lessonId === lesson.id && submission.challengeType === 'mcq'
  );
  const submittedMcqQuestions = existingMcqSubmission?.mcqQuestions?.length
    ? existingMcqSubmission.mcqQuestions
    : configuredMcqQuestions;
  const hasSavedMcqAnswers = isMcq &&
    submittedMcqQuestions.length > 0 &&
    submittedMcqQuestions.every(question => Boolean(existingMcqSubmission?.mcqAnswers?.[question.id]));
  const mcqQuestions = hasSavedMcqAnswers ? submittedMcqQuestions : configuredMcqQuestions;
  const storageKey = `bitwise-creative-challenge:${user?.uid || user?.username || 'guest'}:${course.id}:${lesson.id}`;
  const [pseudoCode, setPseudoCode] = useState('');
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, string>>({});
  const [currentMcqQuestionIndex, setCurrentMcqQuestionIndex] = useState(0);
  const [flowNodes, setFlowNodes] = useState<FlowNode[]>([
    { id: 'node-1', type: 'Start / End', text: 'Start' },
    { id: 'node-2', type: 'Input / Output', text: '' },
    { id: 'node-3', type: 'Decision', text: '', branches: { yes: [{ id: 'node-3-yes-1', text: '' }], no: [{ id: 'node-3-no-1', text: '' }] } },
    { id: 'node-4', type: 'Start / End', text: 'End' }
  ]);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const isRedoRequested = progress.redoCreativeChallengeLessonIds?.includes(lesson.id) === true;
  const hasExistingSubmission = isMcq
    ? hasSavedMcqAnswers
    : progress.completedLessonIds.includes(lesson.id) ||
      progress.creativeSubmissions?.some(submission => submission.lessonId === lesson.id) === true;
  const [submitted, setSubmitted] = useState(!isRedoRequested && hasExistingSubmission);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [pendingSubmissionProgress, setPendingSubmissionProgress] = useState<UserProgress | null>(null);
  const [proctorNotice, setProctorNotice] = useState<string | null>(null);
  const [isSplitScreenMode, setIsSplitScreenMode] = useState(false);
  const [isTestStarted, setIsTestStarted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [testTabSwitches, setTestTabSwitches] = useState(0);
  const [testFullscreenExits, setTestFullscreenExits] = useState(0);
  const [testSplitScreenDetections, setTestSplitScreenDetections] = useState(0);
  const previousSplitScreenState = useRef(false);
  const testSubmittedRef = useRef(false);
  const focusLossTimeout = useRef<number | null>(null);

  const recordSecurityViolation = (
    message: string,
    type: 'tab_switch' | 'focus_loss' | 'exit_attempt' = 'focus_loss'
  ) => {
    setProctorNotice(message);
    const updatedProgress = recordProctoringInfraction(user || 'guest', type);
    onProgressUpdate(updatedProgress);
  };

  const showBlockedActionNotice = (message: string) => {
    setProctorNotice(message);
  };

  useEffect(() => {
    const updateSplitScreenState = () => {
      const isLikelySplit = window.screen.availWidth > 0 &&
        window.innerWidth < window.screen.availWidth * 0.8;
      setIsSplitScreenMode(isLikelySplit);
      if (isMcqTest && isTestStarted && !submitted && isLikelySplit && !previousSplitScreenState.current) {
        setTestSplitScreenDetections(count => count + 1);
        recordSecurityViolation('Split-screen detected during the test.', 'exit_attempt');
      }
      previousSplitScreenState.current = isLikelySplit;
    };

    updateSplitScreenState();
    window.addEventListener('resize', updateSplitScreenState);
    return () => window.removeEventListener('resize', updateSplitScreenState);
  }, [isMcqTest, isTestStarted, submitted, user, onProgressUpdate]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (focusLossTimeout.current !== null) {
          window.clearTimeout(focusLossTimeout.current);
          focusLossTimeout.current = null;
        }
        if (isMcqTest && isTestStarted && !submitted) {
          setTestTabSwitches(count => count + 1);
          recordSecurityViolation('Tab switch or window minimization detected.', 'tab_switch');
        }
      }
    };

    const handleWindowBlur = () => {
      if (document.hidden || focusLossTimeout.current !== null) return;
      if (isMcqTest && isTestStarted && !submitted) {
        setTestTabSwitches(count => count + 1);
        recordSecurityViolation('Browser window focus lost during the test.', 'tab_switch');
        return;
      }
      if (isMcq) return;
      focusLossTimeout.current = window.setTimeout(() => {
        focusLossTimeout.current = null;
        if (!document.hidden) {
          recordSecurityViolation('Window focus lost or another application was opened.');
        }
      }, 100);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      if (focusLossTimeout.current !== null) {
        window.clearTimeout(focusLossTimeout.current);
        focusLossTimeout.current = null;
      }
    };
  }, [user, onProgressUpdate, isMcq, isMcqTest, isTestStarted, submitted]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fullscreenActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fullscreenActive);
      if (isMcqTest && isTestStarted && !submitted && !testSubmittedRef.current && !fullscreenActive) {
        setTestFullscreenExits(count => count + 1);
        recordSecurityViolation('Fullscreen was exited during the test.', 'exit_attempt');
      }
    };

    setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [isMcqTest, isTestStarted, submitted, user, onProgressUpdate]);

  useEffect(() => {
    const blockClipboardAndShortcuts = (event: Event, message: string) => {
      event.preventDefault();
      showBlockedActionNotice(message);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditorTarget = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
      if (!isEditorTarget) return;

      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const blocked = (modifier && ['c', 'v', 'x', 's', 'p'].includes(key)) ||
        event.key === 'PrintScreen' ||
        event.code === 'PrintScreen' ||
        (modifier && event.shiftKey && key === 's');

      if (blocked) {
        blockClipboardAndShortcuts(event, 'Clipboard or screenshot action blocked.');
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT') {
        blockClipboardAndShortcuts(event, 'Context menu blocked.');
      }
    };

    const handleCopy = (event: ClipboardEvent) => blockClipboardAndShortcuts(event, 'Copy attempt blocked.');
    const handleCut = (event: ClipboardEvent) => blockClipboardAndShortcuts(event, 'Cut attempt blocked.');
    const handlePaste = (event: ClipboardEvent) => blockClipboardAndShortcuts(event, 'Paste attempt blocked.');

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('copy', handleCopy);
    document.addEventListener('cut', handleCut);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('contextmenu', handleContextMenu);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('cut', handleCut);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [user, onProgressUpdate]);

  useEffect(() => {
    if (!proctorNotice) return;
    const timeoutId = window.setTimeout(() => setProctorNotice(null), 4500);
    return () => window.clearTimeout(timeoutId);
  }, [proctorNotice]);

  useEffect(() => {
    setPseudoCode('');
    setMcqAnswers({});
    setCurrentMcqQuestionIndex(0);
    setFlowNodes(defaultFlowNodes);
    setSavedAt(null);
    setIsSubmitting(false);
    setSubmissionError(null);
    setPendingSubmissionProgress(null);
    setIsTestStarted(false);
    setIsFullscreen(Boolean(document.fullscreenElement));
    setTestTabSwitches(0);
    setTestFullscreenExits(0);
    setTestSplitScreenDetections(0);
    previousSplitScreenState.current = false;
    testSubmittedRef.current = false;
  }, [storageKey, lesson.id]);

  useEffect(() => {
    if (isRedoRequested) {
      localStorage.removeItem(storageKey);
      setMcqAnswers({});
      setCurrentMcqQuestionIndex(0);
      return;
    }
    if (hasExistingSubmission) return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      setPseudoCode(parsed.pseudoCode || '');
      setMcqAnswers(parsed.mcqAnswers || {});
      setCurrentMcqQuestionIndex(Number.isInteger(parsed.currentMcqQuestionIndex)
        ? Math.min(Math.max(0, parsed.currentMcqQuestionIndex), Math.max(0, (lesson.challenge?.mcqQuestions?.length || 1) - 1))
        : 0);
      setFlowNodes(Array.isArray(parsed.flowNodes)
        ? parsed.flowNodes.map((node: FlowNode) => node.type === 'Decision' && !node.branches
          ? {
            ...node,
            branches: {
              yes: [{ id: `${node.id}-yes-1`, text: '' }],
              no: [{ id: `${node.id}-no-1`, text: '' }]
            }
          }
          : node)
        : defaultFlowNodes);
      setSavedAt(parsed.savedAt || null);
    } catch {
      // Ignore malformed local drafts and start with an empty challenge.
    }
  }, [storageKey, lesson.id, isRedoRequested, hasExistingSubmission, mcqQuestions.length]);

  useEffect(() => {
    if (isRedoRequested) {
      setSubmitted(false);
      setPendingSubmissionProgress(null);
      setMcqAnswers({});
      setCurrentMcqQuestionIndex(0);
      return;
    }

    setSubmitted(hasExistingSubmission && !pendingSubmissionProgress);
    if (hasSavedMcqAnswers && existingMcqSubmission?.mcqAnswers) {
      setMcqAnswers(existingMcqSubmission.mcqAnswers);
    }
  }, [lesson.id, isRedoRequested, hasExistingSubmission, hasSavedMcqAnswers, existingMcqSubmission, pendingSubmissionProgress]);

  useEffect(() => {
    const draft = JSON.stringify({ pseudoCode, flowNodes, mcqAnswers, currentMcqQuestionIndex, savedAt: new Date().toISOString() });
    localStorage.setItem(storageKey, draft);
    setSavedAt(new Date().toISOString());
  }, [pseudoCode, flowNodes, mcqAnswers, currentMcqQuestionIndex, storageKey]);

  const saveMcqAnswer = (questionId: string, optionId: string) => {
    if (submitted || mcqAnswers[questionId]) return;

    const updatedAnswers = { ...mcqAnswers, [questionId]: optionId };
    const savedTime = new Date().toISOString();
    localStorage.setItem(storageKey, JSON.stringify({
      pseudoCode,
      flowNodes,
      mcqAnswers: updatedAnswers,
      currentMcqQuestionIndex,
      savedAt: savedTime
    }));
    setMcqAnswers(updatedAnswers);
    setSavedAt(savedTime);
  };

  const goToNextMcqQuestion = () => {
    const currentQuestion = lesson.challenge?.mcqQuestions?.[currentMcqQuestionIndex];
    if (!currentQuestion || !mcqAnswers[currentQuestion.id]) return;
    const nextIndex = currentMcqQuestionIndex + 1;
    const savedTime = new Date().toISOString();
    localStorage.setItem(storageKey, JSON.stringify({
      pseudoCode,
      flowNodes,
      mcqAnswers,
      currentMcqQuestionIndex: nextIndex,
      savedAt: savedTime
    }));
    setCurrentMcqQuestionIndex(nextIndex);
    setSavedAt(savedTime);
  };

  const enterMcqTestFullscreen = async () => {
    if (isSplitScreenMode) {
      showBlockedActionNotice('Close split-screen mode before starting or resuming the test.');
      return;
    }

    try {
      await document.documentElement.requestFullscreen();
      setIsFullscreen(true);
      setIsTestStarted(true);
      setProctorNotice(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Fullscreen request was denied.';
      showBlockedActionNotice(`Fullscreen mode is required for this test. ${message}`);
    }
  };

  const updateNode = (id: string, changes: Partial<FlowNode>) => {
    setFlowNodes(nodes => nodes.map(node => {
      if (node.id !== id) return node;
      const nextNode = { ...node, ...changes };
      if (changes.type === 'Decision' && !nextNode.branches) {
        nextNode.branches = {
          yes: [{ id: `${id}-yes-${Date.now()}`, text: '' }],
          no: [{ id: `${id}-no-${Date.now()}`, text: '' }]
        };
      }
      if (changes.type && changes.type !== 'Decision') {
        delete nextNode.branches;
      }
      return nextNode;
    }));
  };

  const updateBranchStep = (decisionId: string, branch: FlowBranch, stepId: string, text: string) => {
    setFlowNodes(nodes => nodes.map(node => node.id !== decisionId ? node : {
      ...node,
      branches: {
        yes: node.branches?.yes || [],
        no: node.branches?.no || [],
        [branch]: (node.branches?.[branch] || []).map(step => step.id === stepId ? { ...step, text } : step)
      }
    }));
  };

  const addBranchStep = (decisionId: string, branch: FlowBranch) => {
    setFlowNodes(nodes => nodes.map(node => node.id !== decisionId ? node : {
      ...node,
      branches: {
        yes: node.branches?.yes || [],
        no: node.branches?.no || [],
        [branch]: [...(node.branches?.[branch] || []), { id: `${decisionId}-${branch}-${Date.now()}`, text: '' }]
      }
    }));
  };

  const removeBranchStep = (decisionId: string, branch: FlowBranch, stepId: string) => {
    setFlowNodes(nodes => nodes.map(node => node.id !== decisionId ? node : {
      ...node,
      branches: {
        yes: node.branches?.yes || [],
        no: node.branches?.no || [],
        [branch]: (node.branches?.[branch] || []).filter(step => step.id !== stepId)
      }
    }));
  };

  const hasFlowchartAnswer = flowNodes.some(node => {
    const text = node.text.trim();
    const hasNodeText = text && !(node.type === 'Start / End' && (text === 'Start' || text === 'End'));
    const hasBranchText = (node.branches?.yes || []).some(step => step.text.trim()) ||
      (node.branches?.no || []).some(step => step.text.trim());
    return Boolean(hasNodeText || hasBranchText);
  });
  const currentMcqQuestion = mcqQuestions[currentMcqQuestionIndex];
  const mcqCorrectCount = isMcqTest
    ? mcqQuestions.filter(question => mcqAnswers[question.id] === question.correctOptionId).length
    : 0;
  const mcqScorePercent = isMcqTest && mcqQuestions.length
    ? Math.round((mcqCorrectCount / mcqQuestions.length) * 100)
    : 0;
  const hasMcqAnswer = mcqQuestions.length > 0 &&
    mcqQuestions.every(question => Boolean(mcqAnswers[question.id]));
  const mcqAnsweredCount = mcqQuestions.filter(question => Boolean(mcqAnswers[question.id])).length;
  const mcqProgressPercent = mcqQuestions.length
    ? submitted
      ? 100
      : Math.round(((currentMcqQuestionIndex + 1) / mcqQuestions.length) * 100)
    : 0;
  const hasAnswer = isMcq
    ? hasMcqAnswer
    : isFlowchart
      ? hasFlowchartAnswer
      : pseudoCode.trim().length > 0;
  const hasCompleteDecisionBranches = flowNodes
    .filter(node => node.type === 'Decision')
    .every(node =>
      (node.branches?.yes || []).some(step => step.text.trim()) &&
      (node.branches?.no || []).some(step => step.text.trim())
    );
  const flowchartNodeCount = flowNodes.reduce(
    (count, node) => count + 1 + (node.branches?.yes.length || 0) + (node.branches?.no.length || 0),
    0
  );

  const handleSubmit = async () => {
    if (isSubmitting) return;
    if (!isLessonAvailable()) {
      showBlockedActionNotice('This lesson is unavailable under the current deadline schedule. The challenge was not submitted.');
      return;
    }
    if (!hasAnswer) {
      window.alert(isMcq
        ? 'Please answer every MCQ question before submitting.'
        : isFlowchart
          ? 'Please describe at least one flowchart step before submitting.'
          : 'Please enter your answer before submitting.');
      return;
    }
    if (isFlowchart && !hasCompleteDecisionBranches) {
      window.alert('Add at least one step to both the Yes and No branches of each Decision node.');
      return;
    }
    if (!window.confirm('Submit this challenge for review? You can no longer edit this draft after submitting.')) return;
    if (!isLessonAvailable()) {
      showBlockedActionNotice('This lesson became unavailable under the deadline schedule. The challenge was not submitted.');
      return;
    }

    setIsSubmitting(true);
    setSubmissionError(null);
    try {
      let updatedProgress = pendingSubmissionProgress;
      if (!updatedProgress) {
        updatedProgress = submitCreativeChallenge(user || 'guest', lesson, course, {
          answerText: isFlowchart ? undefined : pseudoCode,
          flowNodes: isFlowchart ? flowNodes : undefined,
          mcqAnswers: isMcq ? mcqAnswers : undefined,
          tabSwitchesDuringTest: isMcqTest ? testTabSwitches : undefined,
          fullscreenExitsDuringTest: isMcqTest ? testFullscreenExits : undefined,
          splitScreenDetectionsDuringTest: isMcqTest ? testSplitScreenDetections : undefined
        }).updatedProgress;
        setPendingSubmissionProgress(updatedProgress);
        onProgressUpdate(updatedProgress);
      }

      if (!user?.uid) {
        throw new Error('You must be signed in to save this challenge to Firebase.');
      }
      await saveUserProgressToFirestore(user.uid, updatedProgress);
      if (isMcqTest && document.fullscreenElement) {
        testSubmittedRef.current = true;
        try {
          await document.exitFullscreen();
        } catch (error) {
          console.warn('Could not exit fullscreen after test submission:', error);
        }
      }
      setSubmitted(true);
      localStorage.removeItem(storageKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown Firebase error';
      setSubmissionError(`Your challenge is saved on this device, but Firebase sync failed: ${message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const flowNodeStyle = (type: string) => {
    switch (type) {
      case 'Start / End':
        return {
          container: 'rounded-full border-2 border-emerald-400 bg-emerald-50 text-emerald-900',
          icon: 'fa-circle-play'
        };
      case 'Decision':
        return {
          container: '[clip-path:polygon(50%_0%,100%_50%,50%_100%,0%_50%)] border-2 border-amber-400 bg-amber-50 text-amber-900',
          icon: 'fa-code-branch'
        };
      case 'Input / Output':
        return {
          container: 'skew-x-[-10deg] border-2 border-blue-400 bg-blue-50 text-blue-900',
          icon: 'fa-right-left'
        };
      default:
        return {
          container: 'rounded-lg border-2 border-violet-400 bg-violet-50 text-violet-900',
          icon: 'fa-gears'
        };
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2.5 py-1 rounded-md bg-cyan-50 text-cyan-700 border border-cyan-200 text-[10px] font-bold uppercase tracking-wider">
                  {isMcq
                    ? `MCQ ${mcqMode === 'test' ? 'Test' : 'Practice'}`
                    : isFlowchart ? 'Flowchart Challenge' : isAlgorithm ? 'Algorithm Writing Challenge' : 'Pseudo-code Challenge'}
                </span>
                {submitted && <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-full">Submitted</span>}
                {isRedoRequested && <span className="text-[10px] font-bold text-violet-700 bg-violet-50 border border-violet-200 px-2 py-1 rounded-full">Redo Task</span>}
              </div>
              <h1 className="text-2xl font-extrabold text-slate-900">{lesson.title}</h1>
              <p className="text-xs text-slate-500 mt-1">
                {lesson.duration}
                {isMcq
                  ? ` · ${mcqMode === 'test' ? 'Scored after submission' : 'Unscored practice'}`
                  : ` · ${lesson.challenge?.points || 10} points`}
              </p>
            </div>
            {onClose && <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700" title="Close challenge"><i className="fa-solid fa-xmark"></i></button>}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            <span className="flex items-center gap-1.5 font-semibold">
              <i className="fa-solid fa-shield-halved text-amber-600"></i>
              {isMcqTest
                ? 'Fullscreen is required. Tab switches and fullscreen exits are recorded; the test remains available after a warning.'
                : 'Focus loss is monitored; hidden-page events are not counted as tab switches.'}
            </span>
          </div>
          {proctorNotice && (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 flex items-center gap-2">
              <i className="fa-solid fa-triangle-exclamation text-rose-600"></i>
              {proctorNotice}
            </div>
          )}
          {isSplitScreenMode && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 flex items-center gap-2">
              <i className="fa-solid fa-display text-red-600"></i>
              {isMcqTest
                ? 'Split-screen detected. Test questions are disabled until the workspace returns to full width.'
                : 'Split-screen mode detected. Editing is disabled until the workspace returns to full width.'}
            </div>
          )}
          <div className="mt-5 prose prose-slate max-w-none text-sm" dangerouslySetInnerHTML={{ __html: lesson.content || lesson.challenge?.prompt || '' }} />
          {lesson.challenge?.prompt && <div className="mt-4 p-3 rounded-xl bg-cyan-50 border border-cyan-200 text-xs text-cyan-950">{lesson.challenge.prompt}</div>}
        </div>

        {isMcq ? (
          <div className="space-y-4">
            {!isRedoRequested && progress.completedLessonIds.includes(lesson.id) && !hasSavedMcqAnswers && (
              <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                This challenge was previously marked complete, but no MCQ answers were saved. Please answer the questions and submit again to save your review.
              </div>
            )}
            {mcqQuestions.length > 0 && (
              <section className={`overflow-hidden rounded-2xl border p-5 shadow-sm ${
                isMcqTest ? 'border-violet-200 bg-violet-50/60' : 'border-cyan-200 bg-cyan-50/60'
              }`}>
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className={`text-[10px] font-black uppercase tracking-[0.18em] ${
                      isMcqTest ? 'text-violet-700' : 'text-cyan-700'
                    }`}>
                      {submitted ? 'Challenge complete' : isMcqTest ? 'Test progress' : 'Practice progress'}
                    </p>
                    <h2 className="mt-1 text-lg font-extrabold text-slate-900">
                      {submitted ? 'Review your answers' : `Question ${currentMcqQuestionIndex + 1} of ${mcqQuestions.length}`}
                    </h2>
                    <p className="mt-1 text-xs text-slate-600">
                      {submitted
                        ? 'Your selections, correct answers, and explanations are shown below.'
                        : isMcqTest
                          ? `${mcqAnsweredCount} of ${mcqQuestions.length} answered · Results appear after submission.`
                          : `${mcqAnsweredCount} of ${mcqQuestions.length} answered · Choose once, then continue to the next question.`}
                    </p>
                  </div>
                  <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-lg ${
                    isMcqTest ? 'bg-violet-600 text-white' : 'bg-cyan-600 text-white'
                  }`}>
                    <i className={`fa-solid ${submitted ? 'fa-check' : isMcqTest ? 'fa-stopwatch' : 'fa-lightbulb'}`}></i>
                  </div>
                </div>
                <div className="mt-4">
                  <div className="mb-1.5 flex justify-between text-[10px] font-bold text-slate-500">
                    <span>{submitted ? 'Complete' : 'Progress'}</span>
                    <span>{mcqProgressPercent}%</span>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-white/80"
                    role="progressbar"
                    aria-label="MCQ progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={mcqProgressPercent}
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isMcqTest ? 'bg-violet-600' : 'bg-cyan-600'
                      }`}
                      style={{ width: `${mcqProgressPercent}%` }}
                    />
                  </div>
                </div>
              </section>
            )}
            {isMcqTest && !submitted && !isTestStarted ? (
              <section className="flex flex-col gap-5 rounded-2xl border border-violet-200 bg-gradient-to-br from-white to-violet-50 p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-100 text-violet-700">
                    <i className="fa-solid fa-shield-halved text-xl"></i>
                  </div>
                  <div>
                    <h2 className="font-bold text-slate-900">Ready to begin?</h2>
                    <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-600">
                  This test is scored equally per question. Correct answers and explanations appear after you submit.
                  Keep the page in fullscreen; tab switches and fullscreen exits are recorded.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSplitScreenMode}
                  onClick={enterMcqTestFullscreen}
                  className="shrink-0 rounded-xl bg-violet-600 px-5 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <i className="fa-solid fa-expand mr-2"></i>Start test
                </button>
              </section>
            ) : isMcqTest && !submitted && !isFullscreen ? (
              <section className="flex flex-col gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <i className="fa-solid fa-pause mt-0.5 text-amber-700"></i>
                  <div>
                    <h2 className="font-bold text-amber-950">Test paused</h2>
                    <p className="mt-1 text-xs text-amber-900">Re-enter fullscreen to continue answering.</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSplitScreenMode}
                  onClick={enterMcqTestFullscreen}
                  className="shrink-0 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <i className="fa-solid fa-expand mr-2"></i>Return to test
                </button>
              </section>
            ) : (
            <>
            {submitted && isMcqTest && (
              <section className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 bg-gradient-to-r from-emerald-50 to-white p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-xl text-white shadow-sm">
                      <i className="fa-solid fa-trophy"></i>
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-700">Test submitted</p>
                      <h2 className="mt-1 text-lg font-extrabold text-emerald-950">Your result</h2>
                      <p className="mt-1 text-xs text-emerald-800">
                        {mcqCorrectCount} of {mcqQuestions.length} questions answered correctly
                      </p>
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-4xl font-black tracking-tight text-emerald-700">{mcqScorePercent}%</div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Score</div>
                  </div>
                </div>
                <div className="grid grid-cols-1 divide-y divide-emerald-100 bg-white text-[10px] text-slate-600 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="px-4 py-3"><span className="font-bold text-slate-800">{existingMcqSubmission?.tabSwitchesDuringTest ?? testTabSwitches}</span> tab switches</div>
                  <div className="px-4 py-3"><span className="font-bold text-slate-800">{existingMcqSubmission?.fullscreenExitsDuringTest ?? testFullscreenExits}</span> fullscreen exits</div>
                  <div className="px-4 py-3"><span className="font-bold text-slate-800">{existingMcqSubmission?.splitScreenDetectionsDuringTest ?? testSplitScreenDetections}</span> split-screen detections</div>
                </div>
              </section>
            )}
            {mcqQuestions.length === 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
                No MCQ questions have been configured for this challenge yet.
              </div>
            ) : (submitted
              ? mcqQuestions
              : currentMcqQuestion
                ? [currentMcqQuestion]
                : []
            ).map(question => {
              const questionIndex = mcqQuestions.findIndex(item => item.id === question.id);
              const selectedOptionId = mcqAnswers[question.id];
              const answered = Boolean(selectedOptionId);
              const showFeedback = answered && (!isMcqTest || submitted);
              const selectedOption = question.options.find(option => option.id === selectedOptionId);
              const correctOptionIndex = question.options.findIndex(option => option.id === question.correctOptionId);
              const correctOption = question.options[correctOptionIndex];

              return (
                <section key={question.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className={`border-b px-5 py-5 sm:px-6 ${
                    isMcqTest ? 'border-violet-100 bg-violet-50/40' : 'border-cyan-100 bg-cyan-50/40'
                  }`}>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-wider ${
                        isMcqTest ? 'bg-violet-100 text-violet-800' : 'bg-cyan-100 text-cyan-800'
                      }`}>
                        <i className="fa-regular fa-circle-question"></i>
                        Question {questionIndex + 1}
                      </span>
                      {answered && (
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-700">
                          <i className="fa-solid fa-floppy-disk"></i>
                          Saved on this device
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-bold leading-relaxed text-slate-900 sm:text-lg">{question.question}</h2>
                  </div>

                  <div className="grid gap-2.5 p-4 sm:p-6">
                    {question.options.map((option, optionIndex) => {
                      const isSelected = selectedOptionId === option.id;
                      const isCorrect = showFeedback && option.id === question.correctOptionId;
                      const isWrongSelection = showFeedback && isSelected && option.id !== question.correctOptionId;
                      const optionLetter = String.fromCharCode(65 + optionIndex);

                      return (
                        <button
                          type="button"
                          key={option.id}
                          disabled={submitted || answered || (isMcqTest && (!isTestStarted || !isFullscreen || isSplitScreenMode))}
                          onClick={() => saveMcqAnswer(question.id, option.id)}
                          aria-pressed={isSelected}
                          className={`group flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left text-sm transition-all duration-200 ${
                            isCorrect
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-950 shadow-sm'
                              : isWrongSelection
                                ? 'border-rose-300 bg-rose-50 text-rose-950 shadow-sm'
                                : isSelected
                                  ? isMcqTest
                                    ? 'border-violet-400 bg-violet-50 text-violet-950 shadow-sm'
                                    : 'border-cyan-400 bg-cyan-50 text-cyan-950 shadow-sm'
                                  : `border-slate-200 bg-white text-slate-700 ${!answered && !submitted ? 'hover:-translate-y-0.5 hover:border-cyan-300 hover:bg-cyan-50/40 hover:shadow-sm' : ''}`
                          } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 disabled:cursor-default disabled:opacity-100`}
                        >
                          <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-black ${
                            isCorrect
                              ? 'bg-emerald-600 text-white'
                              : isWrongSelection
                                ? 'bg-rose-600 text-white'
                                : isSelected
                                  ? isMcqTest ? 'bg-violet-600 text-white' : 'bg-cyan-600 text-white'
                                  : 'bg-slate-100 text-slate-600 group-hover:bg-white'
                          }`}>
                            {optionLetter}
                          </span>
                          <span className="flex-1 font-medium">{option.text}</span>
                          {isCorrect && <i className="fa-solid fa-circle-check text-emerald-600"></i>}
                          {isWrongSelection && <i className="fa-solid fa-circle-xmark text-rose-600"></i>}
                          {isSelected && !showFeedback && <i className={`fa-solid fa-check ${isMcqTest ? 'text-violet-600' : 'text-cyan-600'}`}></i>}
                          {!answered && !submitted && <i className="fa-solid fa-chevron-right text-[10px] text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500"></i>}
                        </button>
                      );
                    })}
                  </div>

                  {showFeedback && (
                    <div className={`mx-4 mb-4 rounded-2xl border p-4 sm:mx-6 sm:mb-6 ${
                      selectedOptionId === question.correctOptionId
                        ? 'border-emerald-200 bg-emerald-50/70'
                        : 'border-amber-200 bg-amber-50/70'
                    }`}>
                      <div className="flex items-start gap-3">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          selectedOptionId === question.correctOptionId
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-500 text-white'
                        }`}>
                          <i className={`fa-solid ${selectedOptionId === question.correctOptionId ? 'fa-check' : 'fa-lightbulb'}`}></i>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className={`text-xs font-black ${
                            selectedOptionId === question.correctOptionId ? 'text-emerald-950' : 'text-amber-950'
                          }`}>
                            {selectedOptionId === question.correctOptionId ? 'That’s correct!' : 'Let’s review the answer'}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-700">
                            Your answer: <span className="font-bold">{selectedOption?.text || 'Not answered'}</span>
                            {' · '}
                            Correct answer: <span className="font-bold">{correctOptionIndex >= 0
                              ? `${String.fromCharCode(65 + correctOptionIndex)}) `
                              : ''}{correctOption?.text || 'Not provided'}</span>
                          </p>
                          <div className="mt-3 border-t border-slate-200/70 pt-3">
                            <p className="mb-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500">Explanation</p>
                            <div className="whitespace-pre-line text-xs leading-relaxed text-slate-700">
                              {question.explanation || 'No explanation has been provided.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
            {currentMcqQuestion && !submitted && (
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div>
                  <p className="text-xs font-bold text-slate-800">
                    {currentMcqQuestionIndex < mcqQuestions.length - 1 ? 'Ready for the next question?' : 'Ready to submit?'}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {mcqAnswers[currentMcqQuestion.id]
                      ? savedAt ? 'Your answer has been saved on this device.' : 'Your answer is selected.'
                      : 'Select one option to continue.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!mcqAnswers[currentMcqQuestion.id] || submitted || isSubmitting || (isMcqTest && (!isTestStarted || !isFullscreen || isSplitScreenMode))}
                  onClick={currentMcqQuestionIndex < mcqQuestions.length - 1 ? goToNextMcqQuestion : handleSubmit}
                  className={`inline-flex items-center justify-center rounded-xl px-5 py-3 text-xs font-bold text-white shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isMcqTest ? 'bg-violet-600 hover:bg-violet-700' : 'bg-cyan-600 hover:bg-cyan-700'
                  }`}
                >
                  <span>{isSubmitting
                    ? 'Saving to Firebase...'
                    : currentMcqQuestionIndex < mcqQuestions.length - 1
                      ? 'Next question'
                      : 'Submit challenge'}</span>
                  <i className={`fa-solid ${isSubmitting ? 'fa-spinner fa-spin' : currentMcqQuestionIndex < mcqQuestions.length - 1 ? 'fa-arrow-right' : 'fa-paper-plane'} ml-2`}></i>
                </button>
              </div>
            )}
            </>
            )}
          </div>
        ) : isFlowchart ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-bold text-slate-900">Build your flowchart</h2>
                <p className="text-xs text-slate-500">Add nodes in execution order. Decision nodes split into Yes and No branches that merge back into the main flow.</p>
              </div>
              <button type="button" onClick={() => setFlowNodes(nodes => [...nodes, { id: `node-${Date.now()}`, type: 'Process', text: '' }])} disabled={submitted || isSplitScreenMode} className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold disabled:opacity-50"><i className="fa-solid fa-plus mr-1"></i>Add node</button>
            </div>
            <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Flowchart preview</h3>
                  <p className="text-[11px] text-slate-500">Your steps are visualized in execution order.</p>
                </div>
                <span className="text-[10px] font-semibold text-slate-500">{flowchartNodeCount} nodes</span>
              </div>
              <div className="flex flex-col items-center overflow-x-auto pb-2">
                {flowNodes.map((node, index) => {
                  const style = flowNodeStyle(node.type);
                  return (
                    <React.Fragment key={`preview-${node.id}`}>
                      <div className={`w-full max-w-sm min-h-[64px] px-6 py-3 flex items-center justify-center gap-2 text-center shadow-sm ${style.container}`}>
                        <i className={`fa-solid ${style.icon} shrink-0`}></i>
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wide opacity-70">{node.type}</div>
                          <div className="text-sm font-semibold break-words">{node.text.trim() || 'Describe this step'}</div>
                        </div>
                      </div>
                      {node.type === 'Decision' && (
                        <>
                          <div className="h-7 flex flex-col items-center justify-center text-slate-400">
                            <div className="h-4 border-l-2 border-dashed border-slate-300"></div>
                            <i className="fa-solid fa-code-branch text-[10px]"></i>
                          </div>
                          <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
                            {(['yes', 'no'] as const).map(branch => {
                              const branchSteps = node.branches?.[branch] || [];
                              const isYes = branch === 'yes';
                              return (
                                <div key={`${node.id}-${branch}`} className={`rounded-xl border p-3 ${isYes ? 'border-emerald-200 bg-emerald-50/60' : 'border-rose-200 bg-rose-50/60'}`}>
                                  <div className={`mb-2 text-center text-[10px] font-black uppercase tracking-wider ${isYes ? 'text-emerald-700' : 'text-rose-700'}`}>
                                    {isYes ? 'Yes' : 'No'}
                                  </div>
                                  <div className="space-y-2">
                                    {branchSteps.length === 0 && <div className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-3 text-center text-[10px] text-slate-400">Add a branch step</div>}
                                    {branchSteps.map((step, stepIndex) => (
                                      <React.Fragment key={step.id}>
                                        {stepIndex > 0 && <div className="text-center text-slate-400"><i className="fa-solid fa-chevron-down text-[9px]"></i></div>}
                                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-center text-xs font-semibold text-slate-800">
                                          {step.text.trim() || 'Describe this step'}
                                        </div>
                                      </React.Fragment>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="mt-2 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-[9px] font-bold uppercase tracking-wide text-violet-700">
                            Branches merge
                          </div>
                        </>
                      )}
                      {index < flowNodes.length - 1 && (
                        <div className="h-9 flex flex-col items-center justify-center text-slate-400">
                          <div className="h-5 border-l-2 border-dashed border-slate-300"></div>
                          <i className="fa-solid fa-chevron-down text-xs"></i>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              {flowNodes.map((node, index) => (
                <React.Fragment key={node.id}>
                  <div className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50">
                    <span className="w-7 h-7 rounded-full bg-cyan-100 text-cyan-700 flex items-center justify-center text-xs font-bold">{index + 1}</span>
                    <select value={node.type} disabled={submitted || isSplitScreenMode} onChange={event => updateNode(node.id, { type: event.target.value })} className="w-32 border border-slate-200 rounded-lg px-2 py-2 text-xs bg-white">
                      {flowNodeTypes.map(type => <option key={type}>{type}</option>)}
                    </select>
                    <input value={node.text} disabled={submitted || isSplitScreenMode} onChange={event => updateNode(node.id, { text: event.target.value })} placeholder="Describe this step" className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white" />
                    <button type="button" disabled={submitted || isSplitScreenMode || flowNodes.length <= 2} onClick={() => setFlowNodes(nodes => nodes.filter(item => item.id !== node.id))} className="text-slate-400 hover:text-red-600 disabled:opacity-30" title="Remove node"><i className="fa-solid fa-trash"></i></button>
                  </div>
                  {node.type === 'Decision' && (
                    <div className="ml-9 grid grid-cols-1 gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 sm:grid-cols-2">
                      {(['yes', 'no'] as const).map(branch => {
                        const branchSteps = node.branches?.[branch] || [];
                        const isYes = branch === 'yes';
                        return (
                          <div key={`${node.id}-editor-${branch}`} className="min-w-0 rounded-lg border border-white bg-white/80 p-3">
                            <div className={`mb-2 flex items-center justify-between text-xs font-black uppercase tracking-wide ${isYes ? 'text-emerald-700' : 'text-rose-700'}`}>
                              <span><i className={`fa-solid ${isYes ? 'fa-check' : 'fa-xmark'} mr-1`}></i>{isYes ? 'Yes branch' : 'No branch'}</span>
                              <button
                                type="button"
                                disabled={submitted || isSplitScreenMode}
                                onClick={() => addBranchStep(node.id, branch)}
                                className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <i className="fa-solid fa-plus mr-1"></i>Add step
                              </button>
                            </div>
                            <div className="space-y-2">
                              {branchSteps.map((step, stepIndex) => (
                                <div key={step.id} className="flex min-w-0 items-center gap-2">
                                  <span className="w-5 shrink-0 text-center text-[10px] font-bold text-slate-400">{stepIndex + 1}</span>
                                  <input
                                    value={step.text}
                                    disabled={submitted || isSplitScreenMode}
                                    onChange={event => updateBranchStep(node.id, branch, step.id, event.target.value)}
                                    placeholder={`${isYes ? 'Yes' : 'No'} path step`}
                                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none focus:border-cyan-500"
                                  />
                                  <button
                                    type="button"
                                    disabled={submitted || isSplitScreenMode}
                                    onClick={() => removeBranchStep(node.id, branch, step.id)}
                                    className="shrink-0 text-slate-400 hover:text-red-600 disabled:opacity-30"
                                    title="Remove branch step"
                                  >
                                    <i className="fa-solid fa-trash text-[10px]"></i>
                                  </button>
                                </div>
                              ))}
                              {branchSteps.length === 0 && (
                                <p className="py-2 text-center text-[10px] text-rose-600">Add at least one step for this branch.</p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      <div className="text-center text-[10px] font-semibold text-violet-700 sm:col-span-2">
                        <i className="fa-solid fa-code-merge mr-1"></i>Yes and No paths merge before the next main-flow node.
                      </div>
                    </div>
                  )}
                  {index < flowNodes.length - 1 && <div className="text-center text-slate-400"><i className="fa-solid fa-arrow-down"></i></div>}
                </React.Fragment>
              ))}
            </div>
            {lesson.challenge?.requiredNodes && <p className="mt-4 text-[11px] text-slate-500"><strong>Required elements:</strong> {lesson.challenge.requiredNodes.join(', ')}</p>}
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
            <div className="flex items-center justify-between mb-3">
              <div><h2 className="font-bold text-slate-900">{isAlgorithm ? 'Write your algorithm' : 'Write your pseudo-code'}</h2><p className="text-xs text-slate-500">{isAlgorithm ? 'Write numbered, unambiguous steps from input to output.' : 'Use clear steps, conditions, loops, and meaningful names.'}</p></div>
              {savedAt && !submitted && <span className="text-[10px] text-emerald-600"><i className="fa-solid fa-cloud-arrow-up mr-1"></i>Draft saved</span>}
            </div>
            <textarea value={pseudoCode} disabled={submitted || isSplitScreenMode} onChange={event => setPseudoCode(event.target.value)} placeholder={isAlgorithm ? '1. START\n2. READ input\n3. PROCESS the input\n4. DISPLAY output\n5. END' : 'BEGIN\n  READ input\n  IF ... THEN\n    DISPLAY ...\n  END IF\nEND'} className="w-full min-h-[300px] p-4 rounded-xl border border-slate-300 bg-slate-950 text-emerald-300 font-mono text-sm leading-relaxed outline-none focus:ring-2 focus:ring-cyan-500 disabled:opacity-60" />
            {lesson.challenge?.expectedElements && <p className="mt-3 text-[11px] text-slate-500"><strong>Expected elements:</strong> {lesson.challenge.expectedElements.join(', ')}</p>}
          </div>
        )}

        {submissionError && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
            <i className="fa-solid fa-triangle-exclamation mr-2"></i>{submissionError}
          </div>
        )}

        {!isMcq && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-500">{submitted ? 'This challenge has been submitted for review.' : 'Your draft is saved automatically on this browser.'}</span>
            <button type="button" onClick={handleSubmit} disabled={submitted || isSubmitting || !hasAnswer || (isFlowchart && !hasCompleteDecisionBranches)} title={!hasAnswer ? (isFlowchart ? 'Fill in at least one flowchart step before submitting' : 'Enter your answer before submitting') : isFlowchart && !hasCompleteDecisionBranches ? 'Add at least one step to both paths for each Decision node' : undefined} className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold disabled:opacity-50"><i className="fa-solid fa-paper-plane mr-1.5"></i>{isSubmitting ? 'Saving to Firebase...' : submitted ? 'Submitted' : 'Submit Challenge'}</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default CreativeChallengeWorkspace;
