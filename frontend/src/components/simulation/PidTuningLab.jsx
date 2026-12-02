import { useState, useEffect, useRef } from 'react'
import {
  Activity,
  Sliders,
  Flame,
  Wind,
  CheckCircle2,
  Sparkles,
  RotateCcw,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { factoryAudio } from './FactoryAudio'

export default function PidTuningLab({ roundData, onComplete }) {
  // Optional per-major copy block; every value falls back to the original
  // thermal-lab wording so EE-E1 keeps rendering exactly as before.
  const ui = roundData?.ui || {}
  const unit = ui.unit || '°C'
  const axisMin = Number.isFinite(Number(ui.axisMin)) ? Number(ui.axisMin) : 100
  const axisMax = Number.isFinite(Number(ui.axisMax)) ? Number(ui.axisMax) : 250
  const span = axisMax - axisMin
  const ambientValue = Number.isFinite(Number(ui.ambientValue)) ? Number(ui.ambientValue) : 25
  const safeBand = Number.isFinite(Number(ui.safeBand)) ? Number(ui.safeBand) : span / 50
  const disturbanceAmount = Number.isFinite(Number(ui.disturbanceAmount))
    ? Number(ui.disturbanceAmount)
    : 35

  const [kp, setKp] = useState(25)
  const [ki, setKi] = useState(10)
  const [kd, setKd] = useState(10)

  const initialValue = Number.isFinite(Number(ui.initialValue)) ? Number(ui.initialValue) : 165
  const [currentValue, setCurrentValue] = useState(initialValue)
  // The simulation loop runs on a ref so an injected disturbance is picked up
  // immediately even while the effect (re)start condition is not met.
  const valueRef = useRef(initialValue)
  const [isStable, setIsStable] = useState(false)
  const [feedback, setFeedback] = useState(null)

  const canvasRef = useRef(null)
  const historyRef = useRef([]) // Store past 80 response points
  const animRef = useRef(null)

  const targetValue = roundData?.targetValue || 200

  // Closed-loop physics with the user's PID values (works for any unit)
  useEffect(() => {
    let integral = 0
    let lastError = targetValue - valueRef.current

    const interval = setInterval(() => {
      const error = targetValue - valueRef.current
      integral += error * 0.05
      // Anti-windup
      integral = Math.max(-100, Math.min(100, integral))

      const derivative = (error - lastError) / 0.05
      lastError = error

      // PID control output (actuator power %)
      const pTerm = (kp / 100) * error
      const iTerm = (ki / 100) * integral
      const dTerm = (kd / 100) * derivative
      const output = Math.max(0, Math.min(100, pTerm + iTerm + dTerm))

      // Process equation: actuation + dissipation towards the ambient value
      const heatLoss = (valueRef.current - ambientValue) * 0.015
      const heatGain = output * 0.035
      const nextValue = valueRef.current + heatGain - heatLoss

      valueRef.current = nextValue
      setCurrentValue(nextValue)

      historyRef.current.push(nextValue)
      if (historyRef.current.length > 100) {
        historyRef.current.shift()
      }

      // Check stability in the last frames (thresholds scale with the axis span)
      if (historyRef.current.length >= 40) {
        const recent = historyRef.current.slice(-25)
        const maxDiff = Math.max(...recent) - Math.min(...recent)
        const avg = recent.reduce((a, b) => a + b, 0) / recent.length

        if (maxDiff < span / 68 && Math.abs(avg - targetValue) < span / 75 && !isStable) {
          setIsStable(true)
          factoryAudio.playSuccess()
          setFeedback({
            type: 'success',
            text:
              roundData?.successFeedback ||
              `TUYỆT VỜI! Hệ thống đã đạt trạng thái cân bằng bền vững ở ${targetValue}${unit} chuẩn xác, dao động đã bị dập tắt!`,
          })
          onComplete?.({
            roundId: roundData.roundId,
            score: roundData.expReward || 500,
            badge: roundData.badgeAwarded,
            linkedCourse: roundData.linkedCourse,
            submission: { kp, ki, kd },
          })
        }
      }
    }, 50)

    return () => clearInterval(interval)
  }, [kp, ki, kd, targetValue, isStable, roundData, onComplete, unit, span, ambientValue])

  // Canvas graph renderer
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')

    const render = () => {
      const w = canvas.width
      const h = canvas.height

      // Dark background
      ctx.fillStyle = '#0a0f1d'
      ctx.fillRect(0, 0, w, h)

      // Grid lines
      ctx.strokeStyle = '#1e293b'
      ctx.lineWidth = 1
      for (let y = 30; y < h; y += 40) {
        ctx.beginPath()
        ctx.moveTo(40, y)
        ctx.lineTo(w - 20, y)
        ctx.stroke()
      }

      // Map the configured axis range to the canvas height
      const mapY = (v) => h - 30 - ((v - axisMin) / span) * (h - 60)
      const targetY = mapY(targetValue)

      // Safe band around the target
      ctx.fillStyle = 'rgba(16, 185, 129, 0.15)'
      ctx.fillRect(
        40,
        mapY(targetValue + safeBand),
        w - 60,
        mapY(targetValue - safeBand) - mapY(targetValue + safeBand)
      )

      // Target line (dashed green)
      ctx.strokeStyle = '#10b981'
      ctx.lineWidth = 1.5
      ctx.setLineDash([6, 4])
      ctx.beginPath()
      ctx.moveTo(40, targetY)
      ctx.lineTo(w - 20, targetY)
      ctx.stroke()
      ctx.setLineDash([])

      ctx.fillStyle = '#10b981'
      ctx.font = '10px monospace'
      ctx.fillText(
        `${targetValue}${unit} (${ui.targetLabel || 'MỤC TIÊU'})`,
        w - 130,
        targetY - 6
      )

      // Draw the response curve
      const history = historyRef.current
      if (history.length > 1) {
        ctx.strokeStyle = '#38bdf8'
        ctx.lineWidth = 2.5
        ctx.beginPath()

        const stepX = (w - 70) / 100
        history.forEach((valuePoint, i) => {
          const x = 40 + i * stepX
          const y = mapY(valuePoint)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.stroke()
      }

      animRef.current = requestAnimationFrame(render)
    }

    render()

    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current)
    }
  }, [targetValue, axisMin, span, safeBand, unit, ui.targetLabel])

  const injectDisturbance = () => {
    factoryAudio.playAlarm()
    // The loop reads valueRef, so the drop must be written there too —
    // otherwise the next 50ms tick overwrites it and nothing happens.
    const dropped = Math.max(axisMin, valueRef.current - disturbanceAmount)
    valueRef.current = dropped
    setCurrentValue(dropped)
    historyRef.current = []
    setIsStable(false)
    setFeedback({
      type: 'warning',
      text:
        ui.disturbanceFeedback ||
        'BÁO ĐỘNG: Cửa lò bất ngờ mở toang! Nhiệt độ sụt nhanh -35°C, hãy quan sát bộ điều khiển PID bù nhiệt!',
    })
  }

  const handleApplyPreset = () => {
    factoryAudio.playClick()
    const optimal = roundData?.optimalPID || {}
    setKp(Number.isFinite(Number(optimal.kp)) ? Number(optimal.kp) : 60)
    setKi(Number.isFinite(Number(optimal.ki)) ? Number(optimal.ki) : 30)
    setKd(Number.isFinite(Number(optimal.kd)) ? Number(optimal.kd) : 45)
  }

  return (
    <div className="space-y-6">
      {/* Live Graph & Oven View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Real-time Oscilloscope Canvas */}
        <div className="lg:col-span-8 rounded-2xl bg-slate-950 border-2 border-slate-800 p-5 shadow-2xl space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-400" />
              <span className="text-xs font-mono font-bold uppercase text-slate-300">
                {ui.graphTitle || 'Đồ Thị Đáp Ứng Nhiệt Độ Thời Gian Thực (Oscilloscope)'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono text-slate-400">
                {ui.currentLabel || 'Nhiệt độ hiện tại:'}
              </span>
              <span
                className={`text-base font-mono font-bold ${
                  Math.abs(currentValue - targetValue) <= span / 60
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              >
                {currentValue.toFixed(1)}
                {unit}
              </span>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            width={600}
            height={260}
            className="w-full h-auto rounded-xl bg-slate-950 border border-slate-900 block"
          />

          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
              <span>
                {ui.safeBandLabel ||
                  'Dải màu xanh: Vùng nhiệt độ an toàn đạt chuẩn (198°C - 202°C)'}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={injectDisturbance}
              className="text-xs border-amber-600/50 bg-amber-950/40 text-amber-300 hover:bg-amber-900/60 gap-1.5 h-8"
            >
              <Wind className="h-3.5 w-3.5 text-amber-400" />
              {ui.disturbanceLabel || 'Thử thách: Gió lạnh ùa vào lò (-35°C)'}
            </Button>
          </div>
        </div>

        {/* PID Tuning Sliders Control Cockpit */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="border-slate-800 bg-slate-900 text-white shadow-xl">
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-cyan-400" />
                  <h4 className="font-bold text-sm text-slate-200">Bộ Tham Số Điều Khiển PID</h4>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleApplyPreset}
                  className="text-[10px] text-cyan-400 hover:text-cyan-300 p-0 h-auto"
                >
                  ⚡ Gợi ý Mentor
                </Button>
              </div>

              {/* Slider P */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="font-bold text-slate-300">
                    {ui.pLabel || 'Kp (Hệ số tỉ lệ - Phản ứng nhanh)'}
                  </span>
                  <span className="text-cyan-400 font-bold">{kp}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={kp}
                  onChange={(e) => {
                    factoryAudio.playClick()
                    setKp(Number(e.target.value))
                    setIsStable(false)
                  }}
                  className="w-full accent-cyan-500 cursor-pointer"
                />
                <span className="text-[10px] text-slate-500 block">
                  {ui.pCaption || 'Càng cao lò nóng càng nhanh, nhưng dễ bị vọt lố (Overshoot) quá nhiệt.'}
                </span>
              </div>

              {/* Slider I */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="font-bold text-slate-300">
                    {ui.iLabel || 'Ki (Tích phân - Khử sai số tĩnh)'}
                  </span>
                  <span className="text-indigo-400 font-bold">{ki}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={ki}
                  onChange={(e) => {
                    factoryAudio.playClick()
                    setKi(Number(e.target.value))
                    setIsStable(false)
                  }}
                  className="w-full accent-indigo-500 cursor-pointer"
                />
                <span className="text-[10px] text-slate-500 block">
                  {ui.iCaption || 'Khử triệt để độ lệch nhiệt độ tồn đọng, đưa nhiệt về đúng mốc 200°C.'}
                </span>
              </div>

              {/* Slider D */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono">
                  <span className="font-bold text-slate-300">
                    {ui.dLabel || 'Kd (Vi phân - Giảm xóc / Hãm vọt)'}
                  </span>
                  <span className="text-emerald-400 font-bold">{kd}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={kd}
                  onChange={(e) => {
                    factoryAudio.playClick()
                    setKd(Number(e.target.value))
                    setIsStable(false)
                  }}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
                <span className="text-[10px] text-slate-500 block">
                  {ui.dCaption || 'Dự đoán xu hướng và ghìm dao động, chống rung lắc kim đo.'}
                </span>
              </div>

              {/* Feedback Alert */}
              {feedback && (
                <div
                  className={`rounded-lg p-3 text-xs leading-relaxed border ${
                    feedback.type === 'success'
                      ? 'border-emerald-500/50 bg-emerald-950/80 text-emerald-200'
                      : 'border-amber-500/50 bg-amber-950/80 text-amber-200'
                  }`}
                >
                  <strong>{feedback.type === 'success' ? '🏆 ĐẠT CHUẨN: ' : '⚠️ CHÚ Ý: '}</strong>
                  {feedback.text}
                </div>
              )}

              {/* Course Connection Box */}
              {isStable && roundData?.linkedCourse && (
                <div className="rounded-lg bg-indigo-950/80 border border-indigo-700/60 p-3 space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 text-indigo-300 font-bold">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    <span>Môn học dạy thuật toán này:</span>
                  </div>
                  <p className="text-slate-300 font-semibold">
                    [{roundData.linkedCourse.code}] {roundData.linkedCourse.name} ({roundData.linkedCourse.credits} tín chỉ)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Đào tạo tại: {roundData.linkedCourse.school}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
