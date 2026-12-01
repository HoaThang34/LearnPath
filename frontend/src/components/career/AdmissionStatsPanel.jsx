import { useEffect, useMemo, useRef, useState } from 'react'
import * as d3 from 'd3'
import { AlertCircle, BarChart3, Info, Loader2, RefreshCw, TrendingUp } from 'lucide-react'
import { getAdmissionStats } from '@/lib/api'
import {
  buildYearSeries,
  buildIndicatorMatrix,
  chartMax,
  dataStatusText,
  matchConfidenceText,
  DISCLAIMERS,
} from '@/lib/admissionStats'

/**
 * "Tình hình tuyển sinh" panel shown inside the CareerMap drawer (plan F4).
 *
 * Reads `GET /api/tinh-hinh-tuyen-sinh?ma_truong=&major_name=` and renders:
 *   - a D3 bar (Q) + line (N) chart across the available years,
 *   - an indicator × year matrix (Q, N, B, D, G, điểm chuẩn),
 *   - the source and the three fixed disclaimers.
 *
 * Rules it must not break: B is never "độ hot"; D is "Chưa có dữ liệu" when
 * `nv1Status === 'NO_DATA'` (never derived from N or Q); a missing number is
 * never drawn as 0.
 */
export default function AdmissionStatsPanel({ schoolCode, majorName, programKey = null }) {
  const svgRef = useRef(null)
  const [payload, setPayload] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  const hasQuery = Boolean(majorName || programKey)

  useEffect(() => {
    if (!hasQuery) {
      setPayload(null)
      setError('')
      return undefined
    }
    let cancelled = false
    setLoading(true)
    setError('')

    const params = programKey ? { program_key: programKey } : { major_name: majorName }
    if (schoolCode) params.ma_truong = schoolCode

    getAdmissionStats(params)
      .then((res) => {
        if (cancelled) return
        setPayload(res.data || null)
      })
      .catch((err) => {
        if (cancelled || err?.code === 'ERR_CANCELED') return
        console.error('[admission-stats] load failed:', err)
        setError(err.response?.data?.error || 'Không thể tải tình hình tuyển sinh.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [schoolCode, majorName, programKey, reloadKey])

  const available = Boolean(payload && payload.available !== false)
  const program = available && payload.programs?.length ? payload.programs[0] : null
  const years = useMemo(() => (program ? buildYearSeries(program.years) : []), [program])
  const matrix = useMemo(() => (program ? buildIndicatorMatrix(program.years) : []), [program])

  // D3 chart: bars = chỉ tiêu (Q), line = số nhập học (N).
  useEffect(() => {
    if (!program || !svgRef.current || years.length === 0) return undefined
    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const width = 320
    const height = 168
    const margin = { top: 16, right: 10, bottom: 26, left: 38 }
    const innerW = width - margin.left - margin.right
    const innerH = height - margin.top - margin.bottom

    const root = svg
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('role', 'img')
      .attr(
        'aria-label',
        `Biểu đồ chỉ tiêu và số nhập học của ${program.programName} qua các năm ${years
          .map((y) => y.year)
          .join(', ')}`
      )

    const g = root.append('g').attr('transform', `translate(${margin.left},${margin.top})`)

    const x = d3
      .scaleBand()
      .domain(years.map((d) => String(d.year)))
      .range([0, innerW])
      .padding(0.32)

    const y = d3.scaleLinear().domain([0, chartMax(years)]).nice().range([innerH, 0])

    // Y grid + axis (3 ticks, no data → still renders the empty frame).
    g.append('g')
      .call(d3.axisLeft(y).ticks(3).tickSize(-innerW).tickFormat(d3.format('d')))
      .call((sel) => sel.select('.domain').remove())
      .call((sel) => sel.selectAll('line').attr('stroke', '#e2e8f0'))
      .call((sel) => sel.selectAll('text').attr('fill', '#64748b').attr('font-size', 9))

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x).tickSize(0))
      .call((sel) => sel.select('.domain').attr('stroke', '#cbd5e1'))
      .call((sel) => sel.selectAll('text').attr('fill', '#334155').attr('font-size', 10).attr('font-weight', 600))

    // Bars: Q (missing quota → no bar, never a zero-height lie).
    g.selectAll('rect.bar-q')
      .data(years.filter((d) => d.quota !== null))
      .join('rect')
      .attr('class', 'bar-q')
      .attr('x', (d) => x(String(d.year)))
      .attr('width', x.bandwidth())
      .attr('y', (d) => y(d.quota))
      .attr('height', (d) => innerH - y(d.quota))
      .attr('rx', 3)
      .attr('fill', '#94a3b8')

    // Line: N (broken where enrolled is missing — `defined` skips nulls).
    const line = d3
      .line()
      .x((d) => x(String(d.year)) + x.bandwidth() / 2)
      .y((d) => y(d.enrolled))
      .defined((d) => d.enrolled !== null)
      .curve(d3.curveMonotoneX)

    g.append('path')
      .datum(years)
      .attr('fill', 'none')
      .attr('stroke', '#0d9488')
      .attr('stroke-width', 2)
      .attr('d', line)

    g.selectAll('circle.dot-n')
      .data(years.filter((d) => d.enrolled !== null))
      .join('circle')
      .attr('class', 'dot-n')
      .attr('cx', (d) => x(String(d.year)) + x.bandwidth() / 2)
      .attr('cy', (d) => y(d.enrolled))
      .attr('r', 3.5)
      .attr('fill', '#0d9488')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1.5)

    // Value labels: Q above the bar, N above the dot (only when present).
    g.selectAll('text.q-label')
      .data(years.filter((d) => d.quota !== null))
      .join('text')
      .attr('class', 'q-label')
      .attr('x', (d) => x(String(d.year)) + x.bandwidth() / 2)
      .attr('y', (d) => y(d.quota) - 4)
      .attr('text-anchor', 'middle')
      .attr('font-size', 9)
      .attr('font-weight', 700)
      .attr('fill', '#475569')
      .text((d) => d3.format('d')(d.quota))

    g.selectAll('text.n-label')
      .data(years.filter((d) => d.enrolled !== null))
      .join('text')
      .attr('class', 'n-label')
      .attr('x', (d) => x(String(d.year)) + x.bandwidth() / 2)
      .attr('y', (d) => y(d.enrolled) - 8)
      .attr('text-anchor', 'middle')
      .attr('font-size', 9)
      .attr('font-weight', 700)
      .attr('fill', '#0f766e')
      .text((d) => d3.format('d')(d.enrolled))

    return () => {
      svg.selectAll('*').remove()
    }
  }, [program, years])

  if (!hasQuery) return null

  return (
    <section className="mt-4 rounded-lg border border-border bg-background p-3" aria-label="Tình hình tuyển sinh">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
          <BarChart3 className="h-3.5 w-3.5 text-teal-600" />
          Tình hình tuyển sinh
        </h4>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Tải lại dữ liệu"
          aria-label="Tải lại tình hình tuyển sinh"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading && !program && (
        <div className="flex items-center gap-2 py-4 text-[11px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Đang tải dữ liệu tuyển sinh...
        </div>
      )}

      {error && (
        <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700">
          <div className="flex items-start gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-px" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="mt-1.5 font-semibold underline"
          >
            Thử lại
          </button>
        </div>
      )}

      {payload && payload.available === false && (
        <div className="mt-2 rounded-md border border-sky-200 bg-sky-50 p-2 text-[11px] text-sky-800">
          <div className="flex items-start gap-1.5">
            <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
            <span>{payload.message || 'Chưa có dữ liệu tình hình tuyển sinh.'}</span>
          </div>
        </div>
      )}

      {available && !program && !loading && (
        <p className="mt-2 rounded-md border border-dashed border-border p-2 text-[11px] text-muted-foreground">
          Chưa có dữ liệu tình hình tuyển sinh cho ngành này. Dữ liệu được nhập từ bảng công bố của trường.
        </p>
      )}

      {program && (
        <>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            <span className="font-semibold text-foreground">{program.programName}</span>
            {program.programCode ? ` · Mã CT ${program.programCode}` : ''}
            {payload.match?.confidence
              ? ` · ${matchConfidenceText(payload.match.confidence)}`
              : ''}
          </p>

          {/* Chart: Q bars + N line across the available years */}
          <div className="mt-2 rounded-md border border-border/70 bg-white p-1.5">
            <svg ref={svgRef} className="w-full" style={{ height: 'auto', minHeight: 120 }} />
            <div className="flex items-center justify-center gap-4 pt-0.5 pb-1 text-[10px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-400" aria-hidden="true" />
                Chỉ tiêu (Q)
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-0.5 w-4 bg-teal-600" aria-hidden="true" />
                Nhập học (N)
              </span>
            </div>
          </div>

          {/* Indicator × year matrix */}
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-[10.5px] border-collapse">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-1 pr-1.5 text-left font-semibold">Chỉ tiêu</th>
                  {years.map((row) => (
                    <th key={row.year} className="py-1 px-1 text-right font-semibold">
                      {row.year}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.map((row) => (
                  <tr key={row.key} className="border-b border-border/60 last:border-0">
                    <td className="py-1 pr-1.5 text-muted-foreground">{row.label}</td>
                    {row.cells.map((cell) => (
                      <td
                        key={cell.year}
                        className={`py-1 px-1 text-right tabular-nums ${
                          cell.noData
                            ? 'text-slate-400 italic'
                            : cell.flagged
                              ? 'font-bold text-emerald-700'
                              : 'text-foreground'
                        }`}
                        title={cell.note || undefined}
                      >
                        {cell.display}
                        {cell.flagged ? ' ▲' : ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Data status + sources */}
          {program.years.some((row) => row.dataStatus && row.dataStatus !== 'complete') && (
            <p className="mt-1.5 flex items-start gap-1 text-[10px] text-muted-foreground">
              <TrendingUp className="h-3 w-3 shrink-0 mt-px" />
              {program.years
                .filter((row) => row.dataStatus && row.dataStatus !== 'complete')
                .map((row) => `${row.year}: ${dataStatusText(row.dataStatus)}`)
                .join(' · ')}
            </p>
          )}

          {payload.sources?.length > 0 && (
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              Nguồn: {payload.sources.map((s) => s.name || s.type).filter(Boolean).join('; ')}
            </p>
          )}

          <ul className="mt-2 space-y-0.5 border-t border-border pt-1.5 text-[10px] text-muted-foreground">
            {DISCLAIMERS.map((line) => (
              <li key={line} className="flex items-start gap-1">
                <Info className="h-3 w-3 shrink-0 mt-px" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
