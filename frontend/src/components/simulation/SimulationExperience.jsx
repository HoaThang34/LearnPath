import { useState, useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  GraduationCap,
  HelpCircle,
  Layers,
  Play,
  Sparkles,
  TrendingUp,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import Factory3DCanvas from './Factory3DCanvas'
import CabinetTroubleshooter from './CabinetTroubleshooter'
import LogicRunner from './LogicRunner'
import PidTuningLab from './PidTuningLab'
import CareerRadarReport from './CareerRadarReport'
import RotateDevicePrompt from './RotateDevicePrompt'
import { submitSimulationRound, saveSimulationLog } from '@/lib/api'

// One interactive engine per round type. The round data (JSON) decides the
// copy, so every major can theme the same engine differently.
const ROUND_COMPONENTS = {
  troubleshooting: CabinetTroubleshooter,
  logic_sequencer: LogicRunner,
  pid_tuning: PidTuningLab,
}

const STRESS_LABELS = [
  { max: 25, label: 'Nhẹ nhàng', color: 'bg-emerald-400' },
  { max: 50, label: 'Vừa phải', color: 'bg-cyan-400' },
  { max: 75, label: 'Căng thẳng', color: 'bg-amber-400' },
  { max: 100, label: 'Cực độ', color: 'bg-red-400' },
]

function stressMeta(value) {
  const level = Number(value)
  return STRESS_LABELS.find((item) => level <= item.max) || STRESS_LABELS[STRESS_LABELS.length - 1]
}

export default function SimulationExperience({ simData, onBackToHub, userProgress }) {
  const overview = simData?.overview || {}
  const rounds = useMemo(
    () => (Array.isArray(simData?.gameRounds) ? simData.gameRounds : []),
    [simData]
  )
  const showFactory3d = Boolean(overview.showFactory3d)

  const [showIntroModal, setShowIntroModal] = useState(true)
  const [stage, setStage] = useState('brief') // brief | playing | report
  const [roundIndex, setRoundIndex] = useState(0)
  const [roundKey, setRoundKey] = useState(0)
  const [roundStatus, setRoundStatus] = useState('idle') // idle | checking | done | failed | error
  const [roundFeedback, setRoundFeedback] = useState(null)
  const [results, setResults] = useState([])
  const [downtimeSaved, setDowntimeSaved] = useState(0)
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error
  const [saveError, setSaveError] = useState('')

  const currentRound = rounds[roundIndex]
  const totalExp = results.reduce((sum, item) => sum + (item.expEarned || 0), 0)
  const maxExp = rounds.reduce((sum, round) => sum + (round.expReward || 0), 0)

  const startShift = () => {
    setStage('playing')
    setRoundIndex(0)
    setRoundKey((key) => key + 1)
    setResults([])
    setDowntimeSaved(0)
    setRoundStatus('idle')
    setRoundFeedback(null)
    setSaveState('idle')
    setSaveError('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const retryRound = () => {
    setRoundStatus('idle')
    setRoundFeedback(null)
    setRoundKey((key) => key + 1)
  }

  const handleRoundComplete = async (localResult) => {
    if (!currentRound || localResult.roundId !== currentRound.roundId) return
    if (roundStatus === 'checking' || roundStatus === 'done') return

    setRoundStatus('checking')
    setRoundFeedback(null)
    try {
      const res = await submitSimulationRound(simData.majorCode, {
        roundId: currentRound.roundId,
        submission: localResult.submission,
      })
      const data = res.data || {}
      if (data.isSuccess) {
        setResults((prev) => [
          ...prev.filter((item) => item.roundId !== currentRound.roundId),
          {
            roundId: currentRound.roundId,
            expEarned: Number(data.expEarned) || 0,
            badge: data.badge || currentRound.badgeAwarded || null,
            linkedCourse: data.linkedCourse || currentRound.linkedCourse || null,
            submission: localResult.submission,
          },
        ])
        if (Number(localResult.downtimeSaved) > 0) {
          setDowntimeSaved((prev) => prev + Number(localResult.downtimeSaved))
        }
        setRoundStatus('done')
        setRoundFeedback({ type: 'success', text: data.feedback || 'Vòng chơi hoàn thành!' })
      } else {
        setRoundStatus('failed')
        setRoundFeedback({
          type: 'error',
          text: data.feedback || 'Câu trả lời chưa chính xác, hãy thử lại!',
        })
      }
    } catch (err) {
      console.error('[SimulationExperience] submit-round failed:', err.message)
      setRoundStatus('error')
      setRoundFeedback({
        type: 'error',
        text: 'Không thể kiểm tra kết quả vòng chơi. Vui lòng thử lại.',
      })
    }
  }

  const goNextRound = () => {
    if (roundIndex + 1 >= rounds.length) {
      setStage('report')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setRoundIndex((index) => index + 1)
    setRoundStatus('idle')
    setRoundFeedback(null)
    setRoundKey((key) => key + 1)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // Save the shift result once the report is shown (owner-scoped, best effort).
  useEffect(() => {
    if (stage !== 'report' || saveState !== 'idle' || rounds.length === 0) return

    let active = true
    setSaveState('saving')
    setSaveError('')
    saveSimulationLog(simData.majorCode, {
      roundsCompleted: results.map((item) => item.roundId),
      score: totalExp,
      downtimeSaved,
      badges: results.map((item) => item.badge).filter(Boolean),
      radarStats: {
        axes: overview.radarAxes || [],
        score: totalExp,
        maxScore: maxExp,
      },
      reflectionNotes: '',
    })
      .then(() => {
        if (!active) return
        setSaveState('saved')
      })
      .catch((err) => {
        if (!active) return
        console.error('[SimulationExperience] save-log failed:', err.message)
        setSaveState('error')
        setSaveError('Không thể lưu kết quả ca trực. Kết quả vẫn hiển thị trên máy bạn.')
      })

    return () => {
      active = false
    }
    // Only fire once per report visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  const backToBrief = () => {
    setStage('brief')
    setRoundIndex(0)
    setRoundStatus('idle')
    setRoundFeedback(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const RoundComponent = currentRound ? ROUND_COMPONENTS[currentRound.type] : null

  // ==================== REPORT ====================
  if (stage === 'report') {
    return (
      <div className="space-y-4 max-w-5xl mx-auto animate-in fade-in duration-300">
        <RotateDevicePrompt />
        <div className="flex items-center justify-between bg-slate-900 border border-slate-800 p-3.5 rounded-xl shadow-md text-white">
          <button
            onClick={backToBrief}
            className="flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-cyan-400 transition-colors"
          >
            <span className="text-base">←</span> Xem lại giới thiệu ngành
          </button>
          <span className="text-xs font-bold text-emerald-300">
            {results.length}/{rounds.length} vòng hoàn thành · {totalExp} EXP
          </span>
        </div>

        {saveState === 'saving' && (
          <p className="text-center text-xs text-slate-400">Đang lưu kết quả ca trực...</p>
        )}
        {saveState === 'saved' && (
          <p className="text-center text-xs text-emerald-400">
            Đã lưu kết quả vào hồ sơ mô phỏng của bạn.
          </p>
        )}
        {saveState === 'error' && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-red-800 bg-red-950/40 p-3 text-center">
            <p className="text-xs text-red-300">{saveError}</p>
            <Button size="sm" onClick={() => setSaveState('idle')} className="bg-red-700 hover:bg-red-600 text-xs">
              Thử lưu lại
            </Button>
          </div>
        )}

        <CareerRadarReport
          simData={simData}
          userResults={{
            badges: results.map((item) => item.badge).filter(Boolean),
            score: totalExp,
            maxScore: maxExp,
            roundsCompleted: results.map((item) => item.roundId),
          }}
          onReplay={startShift}
        />
      </div>
    )
  }

  // ==================== PLAYING ====================
  if (stage === 'playing') {
    return (
      <div className="mx-auto max-w-5xl px-0 py-6 space-y-5">
        <RotateDevicePrompt />

        {/* Shift progress bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 p-3.5 rounded-xl shadow-md text-white">
          <button
            onClick={backToBrief}
            className="flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-cyan-400 transition-colors"
          >
            <span className="text-base">←</span> Về trang giới thiệu ngành
          </button>
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-cyan-300">
              Vòng {roundIndex + 1}/{rounds.length}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-mono font-bold text-emerald-400">{totalExp} EXP</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-300">{simData.majorName}</span>
          </div>
        </div>

        {/* Round brief */}
        <div className="rounded-2xl border border-cyan-500/30 bg-gradient-to-r from-slate-900 to-slate-950 p-5 space-y-2 text-white">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/20 px-3 py-1 text-[11px] font-bold text-cyan-200 border border-cyan-400/30">
            <Sparkles className="h-3.5 w-3.5" /> {currentRound?.title}
          </span>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{currentRound?.description}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
            <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 font-bold text-amber-300">
              +{currentRound?.expReward} EXP
            </span>
            {currentRound?.badgeAwarded && (
              <span className="rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2.5 py-0.5 font-bold text-indigo-300">
                🏅 {currentRound.badgeAwarded.name}
              </span>
            )}
            {currentRound?.linkedCourse && (
              <span className="rounded-full bg-slate-800 border border-slate-700 px-2.5 py-0.5 font-mono text-slate-300">
                [{currentRound.linkedCourse.code}] {currentRound.linkedCourse.name}
              </span>
            )}
          </div>
        </div>

        {/* Interactive engine */}
        {RoundComponent && currentRound ? (
          <RoundComponent
            key={`${currentRound.roundId}-${roundKey}`}
            roundData={currentRound}
            onComplete={handleRoundComplete}
          />
        ) : (
          <div className="rounded-xl border border-red-800 bg-red-950/40 p-4 text-center text-xs text-red-300">
            Vòng chơi này chưa có nội dung tương tác. Vui lòng chọn ngành khác hoặc báo lại với ban quản trị.
          </div>
        )}

        {/* Server feedback strip */}
        {roundFeedback && (
          <div
            className={`rounded-xl border p-4 text-xs leading-relaxed ${
              roundFeedback.type === 'success'
                ? 'border-emerald-500/50 bg-emerald-950/60 text-emerald-200'
                : 'border-red-500/50 bg-red-950/60 text-red-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p>
                <strong>{roundFeedback.type === 'success' ? '🎯 ' : '❌ '}</strong>
                {roundFeedback.text}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                {(roundStatus === 'failed' || roundStatus === 'error') && (
                  <Button
                    onClick={retryRound}
                    size="sm"
                    variant="outline"
                    className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 text-xs"
                  >
                    Thử lại vòng này
                  </Button>
                )}
                {roundStatus === 'done' && (
                  <Button
                    onClick={goNextRound}
                    size="sm"
                    className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs gap-1.5"
                  >
                    {roundIndex + 1 >= rounds.length ? 'Xem báo cáo ca trực' : 'Vòng tiếp theo'}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {roundStatus === 'checking' && (
          <p className="text-center text-xs text-slate-400">Đang kiểm tra kết quả với máy chủ...</p>
        )}
      </div>
    )
  }

  // ==================== BRIEF (giới thiệu + nội dung ngành) ====================
  return (
    <div className="space-y-6 max-w-5xl mx-auto animate-in fade-in duration-300 relative">
      <RotateDevicePrompt />

      {/* Intro modal */}
      {showIntroModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border-2 border-cyan-500/50 p-5 sm:p-7 shadow-2xl text-white space-y-4 sm:space-y-5 animate-in zoom-in-95 duration-200">
            <button
              onClick={() => setShowIntroModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              title="Đóng cửa sổ"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-cyan-500/20 px-3 py-1 text-xs font-bold text-cyan-300 border border-cyan-400/30">
                <Sparkles className="h-3.5 w-3.5 text-cyan-400" /> Mô Phỏng Nghề Nghiệp
              </div>
              <h3 className="text-xl sm:text-2xl font-extrabold text-slate-100 tracking-tight">
                {overview.title || simData.majorName}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                {overview.description || simData.badgeTitle}
              </p>
            </div>

            <div className="space-y-3 bg-slate-950/70 p-4 rounded-xl border border-slate-800 text-xs">
              <span className="font-bold text-cyan-400 uppercase tracking-wider block text-[11px]">
                Cách chơi siêu đơn giản (3 bước):
              </span>
              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-950 text-cyan-400 border border-cyan-800 font-bold">
                  1
                </div>
                <div>
                  <strong className="text-slate-100 block">
                    {showFactory3d ? 'Xoay không gian 3D 360 độ' : 'Đọc nhanh tình huống ca trực'}
                  </strong>
                  <span className="text-slate-400">
                    {showFactory3d
                      ? 'Kéo chuột hoặc vuốt tay trên màn hình để ngắm toàn cảnh nhà máy và robot từ mọi hướng.'
                      : 'Xem 1 ngày làm việc thực tế và các tình huống bạn sắp phải xử lý.'}
                  </span>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-950 text-amber-400 border border-amber-800 font-bold">
                  2
                </div>
                <div>
                  <strong className="text-slate-100 block">Hoàn thành {rounds.length} vòng chơi</strong>
                  <span className="text-slate-400">
                    {rounds.map((round) => round.title.replace(/^Vòng \d+:\s*/, '')).join(' ➔ ')}
                  </span>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-950 text-emerald-400 border border-emerald-800 font-bold">
                  3
                </div>
                <div>
                  <strong className="text-slate-100 block">Nhận báo cáo & huy hiệu</strong>
                  <span className="text-slate-400">
                    Biểu đồ radar tố chất, huy hiệu thành tích và cầu nối môn học đại học.
                  </span>
                </div>
              </div>
            </div>

            <Button
              onClick={() => setShowIntroModal(false)}
              className="w-full bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold py-3 text-xs sm:text-sm shadow-xl rounded-xl gap-2 transition-all transform hover:scale-[1.01]"
            >
              <Play className="h-4 w-4 fill-white" /> SẴN SÀNG, BẮT ĐẦU CHƠI NGAY!
            </Button>
          </div>
        </div>
      )}

      {/* Top bar */}
      <div className="flex items-center justify-between bg-slate-900 border border-slate-800 p-3.5 rounded-xl shadow-md text-white">
        <button
          onClick={onBackToHub}
          className="flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-cyan-400 transition-colors"
        >
          <span className="text-base">←</span> Quay lại Menu các ngành
        </button>
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowIntroModal(true)}
            className="text-xs border-slate-700 bg-slate-800 text-cyan-300 hover:bg-slate-700 gap-1.5 h-8"
          >
            <HelpCircle className="h-3.5 w-3.5 text-cyan-400" /> Hướng dẫn chơi
          </Button>
          <div className="hidden sm:flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
            <span className="text-xs font-bold text-slate-200">{simData.majorName}</span>
          </div>
        </div>
      </div>

      {/* Hero */}
      <div className="rounded-2xl bg-gradient-to-br from-indigo-950 via-slate-900 to-cyan-950 border border-slate-800 p-6 sm:p-8 text-white shadow-xl space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full bg-cyan-500/20 px-3 py-1 text-xs font-semibold text-cyan-200 border border-cyan-400/30">
          <Briefcase className="h-4 w-4 text-cyan-300" /> {simData.badgeTitle}
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          {overview.title || simData.majorName}
        </h2>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-3xl">
          {overview.description}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
          <span className="rounded-full bg-slate-800/80 border border-slate-700 px-2.5 py-0.5 text-slate-300">
            {simData.industryCluster}
          </span>
          <span className="rounded-full bg-slate-800/80 border border-slate-700 px-2.5 py-0.5 font-mono text-cyan-300">
            {simData.majorCode}
          </span>
          <span className="rounded-full bg-slate-800/80 border border-slate-700 px-2.5 py-0.5 text-slate-300">
            <Clock className="h-3 w-3 inline mr-1" />
            {overview.estimatedMinutes || 5} phút trải nghiệm
          </span>
          {userProgress && (
            <span className="rounded-full bg-emerald-950/70 border border-emerald-700 px-2.5 py-0.5 text-emerald-300">
              <CheckCircle2 className="h-3 w-3 inline mr-1" />
              Bạn đã hoàn thành {userProgress.score} EXP
            </span>
          )}
        </div>
      </div>

      {/* 3D hero (only for scripts that opt in) */}
      {showFactory3d && <Factory3DCanvas />}

      {/* Roles */}
      {Array.isArray(overview.roles) && overview.roles.length > 0 && (
        <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
          <CardContent className="p-5 sm:p-6 space-y-4">
            <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
              <Users className="h-4 w-4 text-cyan-400" /> Vị trí công việc sau khi tốt nghiệp
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {overview.roles.map((role, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2"
                >
                  <span className="font-bold text-sm text-slate-100 block">{role.title}</span>
                  <p className="text-xs text-slate-400 leading-relaxed">{role.description}</p>
                  {Array.isArray(role.skills) && role.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {role.skills.map((skill, skillIdx) => (
                        <span
                          key={skillIdx}
                          className="rounded bg-cyan-950/70 border border-cyan-900 px-2 py-0.5 text-[10px] text-cyan-300"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Salary ladder + top employers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {Array.isArray(overview.salaryLadder) && overview.salaryLadder.length > 0 && (
          <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
            <CardContent className="p-5 space-y-3">
              <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-400" /> Thang lương theo kinh nghiệm
              </h3>
              <div className="space-y-2">
                {overview.salaryLadder.map((step, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-3 rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-2.5 text-xs"
                  >
                    <div>
                      <span className="block font-semibold text-slate-200">{step.level}</span>
                      <span className="text-[11px] text-slate-500">{step.note}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-400 whitespace-nowrap">
                      {step.range}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {Array.isArray(overview.topEmployers) && overview.topEmployers.length > 0 && (
          <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
            <CardContent className="p-5 space-y-3">
              <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-amber-400" /> Nơi làm việc tiêu biểu
              </h3>
              <div className="flex flex-wrap gap-2">
                {overview.topEmployers.map((employer, idx) => (
                  <span
                    key={idx}
                    className="rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300"
                  >
                    {employer}
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Day in life */}
      {Array.isArray(simData.dayInLife) && simData.dayInLife.length > 0 && (
        <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
          <CardContent className="p-5 sm:p-6 space-y-4">
            <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
              <Clock className="h-4 w-4 text-cyan-400" /> 1 ngày làm việc thực tế
            </h3>
            <div className="space-y-3">
              {simData.dayInLife.map((slot, idx) => {
                const stress = stressMeta(slot.stressLevel)
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="font-mono text-xs font-bold text-cyan-300">{slot.time}</div>
                    <div className="space-y-1.5">
                      <span className="block font-bold text-sm text-slate-100">{slot.title}</span>
                      <p className="text-xs text-slate-400 leading-relaxed">{slot.detail}</p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {Array.isArray(slot.tools) &&
                          slot.tools.map((tool, toolIdx) => (
                            <span
                              key={toolIdx}
                              className="rounded bg-slate-900 border border-slate-800 px-2 py-0.5 text-[10px] text-slate-400"
                            >
                              {tool}
                            </span>
                          ))}
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-[10px] uppercase tracking-wider text-slate-500">
                          Mức căng thẳng
                        </span>
                        <div className="h-1.5 w-28 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${stress.color}`}
                            style={{ width: `${Math.min(100, Number(slot.stressLevel) || 0)}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-bold text-slate-400">{stress.label}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Rounds preview + CTA */}
      <Card className="border-cyan-500/30 bg-gradient-to-b from-slate-900 to-slate-950 text-white shadow-lg">
        <CardContent className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" /> Ca trực mô phỏng · {rounds.length} vòng
            </h3>
            <span className="text-[11px] text-slate-400">
              Tổng thưởng tối đa <strong className="text-emerald-400 font-mono">{maxExp} EXP</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {rounds.map((round, idx) => (
              <div
                key={round.roundId}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2"
              >
                <span className="text-[10px] font-mono font-bold uppercase text-cyan-400">
                  Vòng {idx + 1}
                </span>
                <span className="block font-bold text-xs text-slate-100 leading-snug">
                  {round.title.replace(/^Vòng \d+:\s*/, '')}
                </span>
                <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-3">
                  {round.description}
                </p>
                <div className="flex items-center justify-between pt-1 text-[10px]">
                  <span className="font-mono font-bold text-emerald-400">+{round.expReward} EXP</span>
                  {round.badgeAwarded && <span className="text-amber-300">🏅 {round.badgeAwarded.name}</span>}
                </div>
              </div>
            ))}
          </div>

          <Button
            onClick={startShift}
            className="w-full bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs sm:text-sm shadow-md gap-2"
          >
            <Play className="h-4 w-4" /> Bắt đầu thử việc ({overview.estimatedMinutes || 5} phút)
            <ChevronRight className="h-4 w-4" />
          </Button>
        </CardContent>
      </Card>

      {/* Reality check */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {Array.isArray(simData.realityCheck?.advantages) && (
          <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5 space-y-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-emerald-800 font-bold text-sm">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-200 text-emerald-700 shadow-xs">
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <span>Điểm sáng của nghề</span>
            </div>
            <ul className="text-xs space-y-2 text-slate-800 font-medium leading-relaxed">
              {simData.realityCheck.advantages.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-200 text-emerald-700 font-bold text-[10px] mt-0.5">
                    ✓
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {Array.isArray(simData.realityCheck?.challenges) && (
          <div className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-5 space-y-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-rose-800 font-bold text-sm">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-200 text-rose-700 shadow-xs">
                <Layers className="h-4 w-4" />
              </div>
              <span>Thách thức phải chấp nhận</span>
            </div>
            <ul className="text-xs space-y-2 text-slate-800 font-medium leading-relaxed">
              {simData.realityCheck.challenges.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-rose-200 text-rose-700 font-bold text-[10px] mt-0.5">
                    ✗
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* RIASEC + admission reference */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
          <CardContent className="p-5 space-y-3">
            <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
              <Compass className="h-4 w-4 text-indigo-400" />
              Sở thích nghề nghiệp (Holland RIASEC)
            </h3>
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span className="rounded bg-indigo-950 border border-indigo-800 px-2 py-1 font-bold text-indigo-300">
                {simData.riasecMapping?.primary} – {simData.riasecMapping?.secondary}
              </span>
              <span>
                {simData.riasecMapping?.primaryName} · {simData.riasecMapping?.secondaryName}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {simData.riasecMapping?.description}
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-800 bg-slate-900 text-white shadow-md">
          <CardContent className="p-5 space-y-3">
            <h3 className="font-bold text-sm text-slate-200 flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-emerald-400" />
              Cầu nối tuyển sinh · {simData.admissionReference?.schoolName}
            </h3>
            <div className="space-y-2 text-xs">
              {Array.isArray(simData.admissionReference?.targetBlocks) &&
                simData.admissionReference.targetBlocks.length > 0 && (
                  <p className="text-slate-400">
                    Tổ hợp xét tuyển:{' '}
                    <strong className="text-slate-200">
                      {simData.admissionReference.targetBlocks.join(', ')}
                    </strong>
                  </p>
                )}
              <div className="space-y-1 font-mono">
                {simData.admissionReference?.benchmarkHistory?.map((row) => (
                  <div key={row.year} className="flex justify-between text-slate-300">
                    <span>Năm {row.year}:</span>
                    <strong className="text-amber-400">{row.score} điểm</strong>
                  </div>
                ))}
              </div>
              {simData.admissionReference?.note && (
                <p className="text-[10px] text-slate-500 leading-relaxed">
                  📌 {simData.admissionReference.note}
                </p>
              )}
              <p className="text-[10px] text-slate-500">
                Tham khảo điểm chuẩn các trường khác tại mục Điểm chuẩn.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Curriculum shortcut */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 border border-slate-800 text-white shadow-lg">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-400 shrink-0">
            <GraduationCap className="h-6 w-6" />
          </div>
          <div>
            <h4 className="font-bold text-sm text-slate-200">
              Học gì để trở thành {simData.majorName}?
            </h4>
            <p className="text-xs text-slate-400">
              Xem toàn bộ khung chương trình đào tạo tại LearnPath.
            </p>
          </div>
        </div>
        <Link to="/chuong-trinh-hoc">
          <Button className="bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs shadow-md gap-1.5 whitespace-nowrap">
            <BookOpen className="h-3.5 w-3.5" /> Xem khung môn học <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </div>
    </div>
  )
}
