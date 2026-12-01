import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Clock,
  GitCompareArrows,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react'
import * as d3 from 'd3'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  compareTwoSnapshots,
  createSnapshot,
  getSnapshots,
} from '@/lib/api'
import {
  NO_DATA,
  defaultPair,
  formatDelta,
  formatMarkTime,
  hollandAxes,
  mbtiPairRows,
  orderByTime,
  parseCompareParam,
  sourceLabel,
  summaryChips,
} from '@/lib/snapshotHelpers'

/** Overlaid D3 radar of the two marks' RIASEC sums (plan D11). */
function HollandRadar({ before, after, beforeLabel, afterLabel }) {
  const svgRef = useRef(null)
  const axesA = useMemo(() => hollandAxes(before), [before])
  const axesB = useMemo(() => hollandAxes(after), [after])

  const series = useMemo(
    () =>
      [
        {
          key: 'before',
          label: beforeLabel,
          axes: axesA,
          color: '#94a3b8',
          complete: axesA.every((axis) => axis.sum !== null),
        },
        {
          key: 'after',
          label: afterLabel,
          axes: axesB,
          color: '#0d9488',
          complete: axesB.every((axis) => axis.sum !== null),
        },
      ].filter((s) => s.complete),
    [axesA, axesB, beforeLabel, afterLabel]
  )

  useEffect(() => {
    if (!svgRef.current) return undefined
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()
    if (series.length === 0) return undefined

    const width = 320
    const height = 250
    const cx = width / 2
    const cy = height / 2 - 6
    const radius = 88
    const maxValue = Math.max(
      50,
      ...series.flatMap((s) => s.axes.map((axis) => axis.sum || 0))
    )

    svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('role', 'img')
      .attr('aria-label', 'Biểu đồ radar điểm Holland của hai mốc thời gian')

    const root = svg.append('g').attr('transform', `translate(${cx},${cy})`)
    const angleFor = (index) => (index / 6) * 2 * Math.PI - Math.PI / 2
    const pointFor = (index, value) => {
      const angle = angleFor(index)
      const r = (Math.max(0, value) / maxValue) * radius
      return [Math.cos(angle) * r, Math.sin(angle) * r]
    }

    // Grid rings + spokes.
    const rings = [0.25, 0.5, 0.75, 1]
    for (const ring of rings) {
      const points = d3.range(6).map((i) => pointFor(i, maxValue * ring))
      root
        .append('polygon')
        .attr('points', points.map((p) => p.join(',')).join(' '))
        .attr('fill', 'none')
        .attr('stroke', '#e2e8f0')
        .attr('stroke-width', ring === 1 ? 1.2 : 0.8)
    }
    d3.range(6).forEach((i) => {
      const [x, y] = pointFor(i, maxValue)
      root
        .append('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', x)
        .attr('y2', y)
        .attr('stroke', '#e2e8f0')
        .attr('stroke-width', 0.8)
    })

    // Axis labels (fixed RIASEC order from the helper).
    axesA.forEach((axis, i) => {
      const [x, y] = pointFor(i, maxValue * 1.16)
      root
        .append('text')
        .attr('x', x)
        .attr('y', y)
        .attr('text-anchor', 'middle')
        .attr('dominant-baseline', 'middle')
        .attr('font-size', 10)
        .attr('font-weight', 700)
        .attr('fill', '#334155')
        .text(`${axis.code}`)
      root
        .append('text')
        .attr('x', x)
        .attr('y', y + 11)
        .attr('text-anchor', 'middle')
        .attr('font-size', 8)
        .attr('fill', '#64748b')
        .text(axis.label)
    })

    // One polygon per mark, drawn on top of each other.
    for (const s of series) {
      const points = s.axes.map((axis, i) => pointFor(i, axis.sum))
      root
        .append('polygon')
        .attr('points', points.map((p) => p.join(',')).join(' '))
        .attr('fill', s.color)
        .attr('fill-opacity', 0.16)
        .attr('stroke', s.color)
        .attr('stroke-width', 2)
      points.forEach(([x, y]) => {
        root
          .append('circle')
          .attr('cx', x)
          .attr('cy', y)
          .attr('r', 3)
          .attr('fill', s.color)
          .attr('stroke', '#fff')
          .attr('stroke-width', 1.2)
      })
    }

    return () => svg.selectAll('*').remove()
  }, [series])

  if (series.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border p-2 text-[11px] text-muted-foreground">
        Một trong hai mốc chưa có đủ 6 nhóm Holland để vẽ biểu đồ. Xem bảng số liệu bên dưới.
      </p>
    )
  }

  return (
    <div>
      <svg ref={svgRef} className="w-full" style={{ height: 'auto' }} />
      <div className="flex items-center justify-center gap-4 text-[11px] text-muted-foreground">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: s.color }}
              aria-hidden="true"
            />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  )
}

function SectionCard({ title, children, empty }) {
  return (
    <Card>
      <CardHeader className="py-3">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-xs">{empty || children}</CardContent>
    </Card>
  )
}

export default function SoSanhTienTrinh() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const [snapshots, setSnapshots] = useState([])
  const [total, setTotal] = useState(0)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const initialPair = parseCompareParam(
    searchParams.get('compare') ||
      (searchParams.get('first') && searchParams.get('second')
        ? `${searchParams.get('first')},${searchParams.get('second')}`
        : null)
  )
  const [firstId, setFirstId] = useState(initialPair ? initialPair.first : '')
  const [secondId, setSecondId] = useState(initialPair ? initialPair.second : '')

  const [comparison, setComparison] = useState(null)
  const [compareLoading, setCompareLoading] = useState(false)
  const [compareError, setCompareError] = useState('')

  const loadList = useCallback(async () => {
    setListLoading(true)
    setListError('')
    try {
      const res = await getSnapshots({ limit: 50 })
      const body = res.data || {}
      const list = body.snapshots || []
      setSnapshots(list)
      setTotal(body.total ?? list.length)
      // Preselect the newest pair once, unless the URL already picked one.
      if (!initialPair) {
        const pair = defaultPair(list)
        if (pair) {
          setFirstId(pair.first)
          setSecondId(pair.second)
        }
      }
    } catch (err) {
      console.error('[so-sanh] list failed:', err)
      setListError(err.response?.data?.error || 'Không thể tải danh sách mốc thời gian.')
    } finally {
      setListLoading(false)
    }
    // initialPair is intentionally read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    loadList()
  }, [loadList])

  const runCompare = useCallback(async (first, second) => {
    if (!first || !second || first === second) {
      setCompareError('Hãy chọn hai mốc thời gian khác nhau.')
      setComparison(null)
      return
    }
    setCompareLoading(true)
    setCompareError('')
    try {
      const res = await compareTwoSnapshots(first, second)
      setComparison(res.data || null)
    } catch (err) {
      console.error('[so-sanh] compare failed:', err)
      setComparison(null)
      setCompareError(err.response?.data?.error || 'Không thể so sánh hai mốc thời gian.')
    } finally {
      setCompareLoading(false)
    }
  }, [])

  // Deep link: ?compare=a,b runs the comparison as soon as the list is in.
  useEffect(() => {
    if (initialPair && snapshots.length > 0 && !comparison && !compareLoading) {
      runCompare(initialPair.first, initialPair.second)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshots, comparison, compareLoading])

  const handleCreate = async () => {
    setCreating(true)
    setCreateError('')
    try {
      await createSnapshot({ source: 'manual' })
      await loadList()
    } catch (err) {
      console.error('[so-sanh] capture failed:', err)
      setCreateError(err.response?.data?.error || 'Không thể tạo mốc thời gian mới.')
    } finally {
      setCreating(false)
    }
  }

  const ordered = orderByTime(snapshots)
  const canCompare = Number(firstId) > 0 && Number(secondId) > 0 && Number(firstId) !== Number(secondId)

  // ---- empty state: no marks yet -----------------------------------------
  if (!listLoading && !listError && total === 0) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 py-10">
        <div className="space-y-2 text-center">
          <h1 className="text-xl font-bold">So sánh tiến trình qua các mốc</h1>
          <p className="text-sm text-muted-foreground">
            Mỗi lần bạn nộp bài trắc nghiệm sở thích hoặc lưu điểm, hệ thống tự tạo một{' '}
            <strong>mốc thời gian</strong> ghi lại Holland, xu hướng tính cách, điểm số và ngành
            mục tiêu tại thời điểm đó. Trang này cho thấy bạn đã đổi gì giữa hai mốc.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button onClick={handleCreate} disabled={creating} className="gap-2 text-sm">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Tạo mốc đầu tiên ngay
          </Button>
          <Link to="/kham-pha-so-thich">
            <Button variant="outline" className="gap-2 text-sm">
              Làm bài khám phá sở thích
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
        {createError && (
          <p role="alert" className="text-center text-xs text-rose-600">
            {createError}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-bold flex items-center gap-2">
            <GitCompareArrows className="h-5 w-5 text-teal-600" />
            So sánh tiến trình qua các mốc
          </h1>
          <p className="text-sm text-muted-foreground">
            {total} mốc đã lưu. Mỗi mốc là ảnh chụp tại một thời điểm — không phải dữ liệu hiện tại.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={loadList} disabled={listLoading} className="gap-1.5 text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${listLoading ? 'animate-spin' : ''}`} />
            Tải lại
          </Button>
          <Button size="sm" onClick={handleCreate} disabled={creating} className="gap-1.5 text-xs">
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Tạo mốc mới
          </Button>
        </div>
      </div>

      {createError && (
        <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
          {createError}
        </p>
      )}

      {listError && (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          {listError}
        </div>
      )}

      {/* Picker */}
      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-sm">Chọn hai mốc để so sánh</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1 text-xs font-medium text-muted-foreground">
              Mốc cũ
              <select
                value={firstId}
                onChange={(e) => setFirstId(e.target.value ? Number(e.target.value) : '')}
                className="mt-1 w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm text-foreground"
              >
                <option value="">— Chọn mốc —</option>
                {ordered.map((s) => (
                  <option key={s.id} value={s.id}>
                    #{s.id} · {formatMarkTime(s.createdAt)} · {sourceLabel(s.source)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex-1 text-xs font-medium text-muted-foreground">
              Mốc mới
              <select
                value={secondId}
                onChange={(e) => setSecondId(e.target.value ? Number(e.target.value) : '')}
                className="mt-1 w-full rounded-md border border-input bg-background px-2.5 py-2 text-sm text-foreground"
              >
                <option value="">— Chọn mốc —</option>
                {ordered.map((s) => (
                  <option key={s.id} value={s.id}>
                    #{s.id} · {formatMarkTime(s.createdAt)} · {sourceLabel(s.source)}
                  </option>
                ))}
              </select>
            </label>
            <Button
              onClick={() => runCompare(Number(firstId), Number(secondId))}
              disabled={!canCompare || compareLoading}
              className="gap-1.5 text-sm"
            >
              {compareLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompareArrows className="h-4 w-4" />}
              So sánh
            </Button>
          </div>
          {compareError && (
            <p role="alert" className="mt-2 text-xs text-rose-600">
              {compareError}
            </p>
          )}
        </CardContent>
      </Card>

      {compareLoading && (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Đang so sánh hai mốc...
        </div>
      )}

      {comparison && !compareLoading && (
        <>
          {/* Summary chips */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              #{comparison.from.id} ({formatMarkTime(comparison.from.createdAt)}) → #
              {comparison.to.id} ({formatMarkTime(comparison.to.createdAt)})
            </span>
            {summaryChips(comparison.summary).map((chip) => (
              <span
                key={chip.key}
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  chip.tone === 'same'
                    ? 'bg-slate-100 text-slate-600'
                    : 'bg-teal-50 text-teal-700 border border-teal-200'
                }`}
              >
                {chip.text}
              </span>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Holland radar */}
            <SectionCard
              title="Điểm Holland (RIASEC)"
              empty={
                !comparison.holland ? (
                  <p className="text-muted-foreground">
                    Chưa có dữ liệu Holland tại một trong hai mốc. Hãy nộp bài trắc nghiệm trước.
                  </p>
                ) : null
              }
            >
              {comparison.holland && (
                <div className="space-y-3">
                  <HollandRadar
                    before={comparison.from.hollandScores}
                    after={comparison.to.hollandScores}
                    beforeLabel={`Mốc #${comparison.from.id}`}
                    afterLabel={`Mốc #${comparison.to.id}`}
                  />
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-1 font-semibold">Nhóm</th>
                        <th className="py-1 text-right font-semibold">Cũ</th>
                        <th className="py-1 text-right font-semibold">Mới</th>
                        <th className="py-1 text-right font-semibold">Δ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.holland.groups.map((group) => (
                        <tr key={group.code} className="border-b border-border/60 last:border-0">
                          <td className="py-1">
                            {group.code} ·{' '}
                            {hollandAxes(comparison.to.hollandScores).find((a) => a.code === group.code)
                              ?.label || ''}
                          </td>
                          <td className="py-1 text-right tabular-nums">{group.before ?? NO_DATA}</td>
                          <td className="py-1 text-right tabular-nums">{group.after ?? NO_DATA}</td>
                          <td
                            className={`py-1 text-right tabular-nums font-semibold ${
                              group.delta > 0
                                ? 'text-emerald-600'
                                : group.delta < 0
                                  ? 'text-rose-600'
                                  : 'text-muted-foreground'
                            }`}
                          >
                            {formatDelta(group.delta, { signed: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-[11px] text-muted-foreground">
                    Mã Holland: {comparison.holland.codeBefore ?? NO_DATA} →{' '}
                    {comparison.holland.codeAfter ?? NO_DATA}
                    {comparison.holland.codeChanged ? ' (đã đổi)' : ' (không đổi)'}
                  </p>
                </div>
              )}
            </SectionCard>

            {/* MBTI pairs */}
            <SectionCard
              title="Xu hướng tính cách (4 trục)"
              empty={
                !comparison.mbti ? (
                  <p className="text-muted-foreground">Chưa có dữ liệu xu hướng tại một trong hai mốc.</p>
                ) : null
              }
            >
              {comparison.mbti && (
                <div className="space-y-2">
                  <p className="text-xs">
                    Loại: <strong>{comparison.mbti.typeBefore ?? NO_DATA}</strong> →{' '}
                    <strong>{comparison.mbti.typeAfter ?? NO_DATA}</strong>
                    {comparison.mbti.typeChanged ? ' (đã đổi)' : ' (không đổi)'}
                  </p>
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-1 font-semibold">Trục</th>
                        <th className="py-1 text-right font-semibold">Cũ</th>
                        <th className="py-1 text-right font-semibold">Mới</th>
                        <th className="py-1 text-right font-semibold">Δ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mbtiPairRows(comparison.mbti.pairs).map((pair) => (
                        <tr key={pair.code} className="border-b border-border/60 last:border-0">
                          <td className="py-1">{pair.label}</td>
                          <td className="py-1 text-right tabular-nums">{pair.beforeText}</td>
                          <td className="py-1 text-right tabular-nums">{pair.afterText}</td>
                          <td
                            className={`py-1 text-right tabular-nums font-semibold ${
                              pair.changed ? 'text-teal-700' : 'text-muted-foreground'
                            }`}
                          >
                            {pair.deltaText}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            {/* Scores */}
            <SectionCard
              title="Điểm học bạ & điểm thi"
              empty={
                comparison.academic.scores.length === 0 &&
                comparison.academic.examScores.length === 0 ? (
                  <p className="text-muted-foreground">
                    Không có thay đổi điểm giữa hai mốc.
                  </p>
                ) : null
              }
            >
              {comparison.academic.scores.length > 0 && (
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-1 font-semibold">Môn</th>
                      <th className="py-1 text-right font-semibold">Cũ</th>
                      <th className="py-1 text-right font-semibold">Mới</th>
                      <th className="py-1 text-right font-semibold">Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.academic.scores.map((row) => (
                      <tr
                        key={`${row.subject}-${row.classLevel}-${row.term}`}
                        className="border-b border-border/60 last:border-0"
                      >
                        <td className="py-1">
                          {row.subject} · L{row.classLevel} · {row.term}
                          {row.status === 'added' && ' (thêm mới)'}
                          {row.status === 'removed' && ' (bị xoá)'}
                        </td>
                        <td className="py-1 text-right tabular-nums">{row.before ?? NO_DATA}</td>
                        <td className="py-1 text-right tabular-nums">{row.after ?? NO_DATA}</td>
                        <td className="py-1 text-right tabular-nums font-semibold">
                          {formatDelta(row.delta, { signed: true })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {comparison.academic.examScores.length > 0 && (
                <table className="mt-3 w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-1 font-semibold">Tổ hợp</th>
                      <th className="py-1 text-right font-semibold">Cũ</th>
                      <th className="py-1 text-right font-semibold">Mới</th>
                      <th className="py-1 text-right font-semibold">Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.academic.examScores.map((row) => (
                      <tr key={row.block} className="border-b border-border/60 last:border-0">
                        <td className="py-1">{row.block}</td>
                        <td className="py-1 text-right tabular-nums">{row.before ?? NO_DATA}</td>
                        <td className="py-1 text-right tabular-nums">{row.after ?? NO_DATA}</td>
                        <td className="py-1 text-right tabular-nums font-semibold">
                          {formatDelta(row.delta, { signed: true })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </SectionCard>

            {/* Targets + majors */}
            <SectionCard
              title="Ngành mục tiêu & điểm phù hợp"
              empty={
                comparison.summary.targetChanges === 0 &&
                comparison.summary.majorChanges === 0 ? (
                  <p className="text-muted-foreground">Không có thay đổi ngành giữa hai mốc.</p>
                ) : null
              }
            >
              <div className="space-y-2">
                {comparison.targets.added.length > 0 && (
                  <div>
                    <p className="mb-1 font-semibold text-emerald-700">Thêm mục tiêu</p>
                    <ul className="space-y-0.5">
                      {comparison.targets.added.map((row) => (
                        <li key={`${row.schoolCode}-${row.majorName}`} className="text-xs">
                          + {row.majorName} · {row.schoolName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {comparison.targets.removed.length > 0 && (
                  <div>
                    <p className="mb-1 font-semibold text-rose-700">Bỏ mục tiêu</p>
                    <ul className="space-y-0.5">
                      {comparison.targets.removed.map((row) => (
                        <li key={`${row.schoolCode}-${row.majorName}`} className="text-xs">
                          − {row.majorName} · {row.schoolName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {comparison.majors.changed.length > 0 && (
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-1 font-semibold">Ngành</th>
                        <th className="py-1 text-right font-semibold">Cũ</th>
                        <th className="py-1 text-right font-semibold">Mới</th>
                        <th className="py-1 text-right font-semibold">Δ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.majors.changed.map((row) => (
                        <tr key={row.programKey} className="border-b border-border/60 last:border-0">
                          <td className="py-1">
                            {row.majorName}
                            <span className="text-muted-foreground"> · {row.schoolName}</span>
                          </td>
                          <td className="py-1 text-right tabular-nums">{row.before ?? NO_DATA}</td>
                          <td className="py-1 text-right tabular-nums">{row.after ?? NO_DATA}</td>
                          <td
                            className={`py-1 text-right tabular-nums font-semibold ${
                              (row.delta || 0) > 0
                                ? 'text-emerald-600'
                                : (row.delta || 0) < 0
                                  ? 'text-rose-600'
                                  : 'text-muted-foreground'
                            }`}
                          >
                            {formatDelta(row.delta, { signed: true })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </SectionCard>
          </div>

          {/* Ask the AI */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50/60 p-4">
            <div className="text-xs text-slate-700">
              <p className="font-semibold">Muốn giải thích chi tiết sự thay đổi?</p>
              <p className="text-muted-foreground">
                Trợ lý AI sẽ dùng công cụ so sánh hai mốc và nêu đúng những gì thay đổi.
              </p>
            </div>
            <Button
              onClick={() => navigate(`/tro-ly-ai?compare=${comparison.from.id},${comparison.to.id}`)}
              className="gap-2 text-sm"
            >
              <Bot className="h-4 w-4" />
              Hỏi AI Agent
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </>
      )}

      {!comparison && !compareLoading && total > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-px" />
          <span>
            Chọn hai mốc rồi bấm <strong>So sánh</strong> để xem Holland, tính cách, điểm số và ngành
            mục tiêu đã đổi gì.
          </span>
        </div>
      )}
    </div>
  )
}
