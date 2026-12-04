import { Download, Smartphone, Apple, Info } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const APP_VERSION = 'v1.0.1'

const platforms = [
  {
    key: 'android',
    title: 'Android',
    fileLabel: 'Tệp APK',
    icon: Smartphone,
    href: 'https://github.com/HoaThang34/LearnPath/releases/download/v1.0.1/LearnPath.apk',
    button: 'Tải xuống APK',
    steps: [
      'Tải tệp LearnPath.apk về điện thoại.',
      'Mở tệp vừa tải và cho phép cài đặt ứng dụng từ nguồn này nếu được hỏi.',
      'Nhấn “Cài đặt” và mở LearnPath.',
    ],
  },
  {
    key: 'ios',
    title: 'iOS (iPhone/iPad)',
    fileLabel: 'Tệp IPA',
    icon: Apple,
    href: 'https://github.com/HoaThang34/LearnPath/releases/download/v1.0.1/LearnPath.ipa',
    button: 'Tải xuống IPA',
    steps: [
      'Tải tệp LearnPath.ipa về thiết bị hoặc máy tính.',
      'Cài đặt bằng công cụ ký/cài đặt IPA (ví dụ AltStore, Sideloadly hoặc TrollStore).',
      'Tin cậy chứng chỉ trong Cài đặt rồi mở LearnPath.',
    ],
  },
]

export default function TaiUngDung() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Tải ứng dụng LearnPath</h1>
        <p className="text-muted-foreground">
          Dùng LearnPath ngay trên điện thoại của bạn. Phiên bản hiện tại: {APP_VERSION}.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {platforms.map((p) => {
          const Icon = p.icon
          return (
            <div key={p.key} className="flex flex-col rounded-xl border bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="font-semibold">{p.title}</h2>
                  <p className="text-xs text-muted-foreground">{p.fileLabel}</p>
                </div>
              </div>
              <ol className="mb-5 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
                {p.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <a
                href={p.href}
                download
                rel="noopener noreferrer"
                className={cn(buttonVariants(), 'mt-auto w-full')}
              >
                <Download className="mr-2 h-4 w-4" />
                {p.button}
              </a>
            </div>
          )
        })}
      </div>

      <div className="flex items-start gap-2 rounded-lg border bg-slate-50 p-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Ứng dụng được phát hành ngoài cửa hàng Google Play/App Store nên hệ điều hành có thể hiển thị
          cảnh báo bảo mật khi cài đặt. Chỉ tải tệp từ liên kết chính thức trên trang này.
        </p>
      </div>
    </div>
  )
}
