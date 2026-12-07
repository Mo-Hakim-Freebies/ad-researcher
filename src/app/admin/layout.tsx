import Link from "next/link";

/**
 * The frame around Ad Researcher's pages: the bar along the top (hidden in the clean views, like the rest of the
 * page's controls) and the column the pages sit in.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-1 flex-col">
      <header data-admin-chrome className="sticky top-0 z-40 bg-paper/85 px-3 py-2 backdrop-blur-sm sm:px-6 sm:py-3">
        <div className="mx-auto w-full max-w-7xl rounded-[1.5rem] bg-ink shadow-card">
          <div className="flex h-12 items-center gap-4 px-4 lg:h-14 lg:gap-5 lg:px-5">
            <Link href="/admin/ad-researcher" className="text-[15px] font-semibold tracking-tight text-paper">
              Ad Researcher
            </Link>
            <span className="text-[12px] text-paper/60">Runs on this computer</span>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
