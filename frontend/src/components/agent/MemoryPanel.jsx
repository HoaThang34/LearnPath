import { Brain, Trash2, X, RefreshCw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * "Bộ nhớ" popover: everything the assistant learned about the user from past
 * conversations. Facts come from /api/agent/memory (labels included), and the
 * user can delete any of them or clear the whole memory.
 */
export default function MemoryPanel({
  open,
  onClose,
  facts = [],
  loading = false,
  error = '',
  onDelete,
  onClear,
  onReload,
}) {
  if (!open) return null

  return (
    <>
      <div
        className="fixed inset-0 z-30 bg-slate-900/10 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Bộ nhớ cá nhân của Trợ lý AI"
        className="absolute right-2 sm:right-6 top-14 z-40 w-[calc(100vw-1rem)] sm:w-96 max-h-[70vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-7 w-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
              <Brain className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-800">Bộ nhớ cá nhân</div>
              <div className="text-[10px] text-muted-foreground truncate">
                Trợ lý học từ các cuộc trò chuyện của bạn
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onReload}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              title="Tải lại"
              aria-label="Tải lại bộ nhớ"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              title="Đóng"
              aria-label="Đóng bộ nhớ"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {error && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              {error}
            </div>
          )}

          {loading && !facts.length && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin text-teal-600" />
              <span>Đang tải bộ nhớ...</span>
            </div>
          )}

          {!loading && !error && !facts.length && (
            <div className="py-6 text-center space-y-1.5">
              <Brain className="h-8 w-8 mx-auto text-slate-300" />
              <p className="text-xs font-medium text-slate-600">Trợ lý chưa học được gì về bạn</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Khi bạn chia sẻ mục tiêu, sở thích hay nỗi lo trong lúc chat, trợ lý sẽ ghi lại ở đây
                để trả lời cá nhân hoá hơn.
              </p>
            </div>
          )}

          <div className="space-y-2">
            {facts.map((fact) => (
              <div
                key={fact.id}
                className="group flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2"
              >
                <div className="flex-1 min-w-0 space-y-0.5">
                  <span className="inline-block text-[10px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-px">
                    {fact.label}
                  </span>
                  <p className="text-xs text-slate-700 leading-relaxed break-words">{fact.fact}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onDelete(fact)}
                  className="p-1 rounded text-slate-300 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                  title="Xoá thông tin này"
                  aria-label={`Xoá: ${fact.fact}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-slate-100 space-y-2">
          <div className="flex items-start gap-1.5 text-[10px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-600 shrink-0 mt-px" />
            <span>
              Chỉ lưu những điều bạn tự chia sẻ trong chat. Bạn có thể xoá bất cứ lúc nào.
            </span>
          </div>
          {facts.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onClear}
              className="w-full h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1.5" />
              Xoá toàn bộ bộ nhớ
            </Button>
          )}
        </div>
      </div>
    </>
  )
}
