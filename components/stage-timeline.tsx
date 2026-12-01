import { cn } from "@/lib/utils";

type Status = "not_started" | "creating" | "in_progress" | "submitted" | "expired";

/**
 * The competition's shape drawn to scale: Stage 1, the break before Stage 2
 * starts on its own, then Stage 2. Segment widths are proportional to time.
 */
export default function StageTimeline({
  stage1Sec,
  stage2Sec,
  breakSec,
  status,
  animate = false,
}: {
  stage1Sec: number;
  stage2Sec: number;
  breakSec: number;
  status?: { 1: Status; 2: Status };
  animate?: boolean;
}) {
  const minutes = (sec: number) => Math.round(sec / 60);
  const stages = [
    { stage: 1 as const, sec: stage1Sec, title: "Tahap 1", detail: "25 soal pilihan ganda", color: "bg-hutan", ring: "border-hutan" },
    { stage: 2 as const, sec: stage2Sec, title: "Tahap 2", detail: "2 soal esai", color: "bg-sungai", ring: "border-sungai" },
  ];

  const fill = (stage: 1 | 2, color: string, ring: string) => {
    const s = status?.[stage];
    if (!s || s === "submitted" || s === "expired" || s === "in_progress") return color;
    return cn("border-2 bg-transparent", ring);
  };

  return (
    <figure className="w-full" aria-label="Alur dan durasi kuis">
      <div className="flex h-4 items-stretch gap-1.5">
        <div
          className={cn("rounded-l-full", fill(1, stages[0].color, stages[0].ring), animate && "grow-x")}
          style={{ flexGrow: stage1Sec }}
        />
        <div
          className="self-center border-t-2 border-dotted border-gambut/35"
          style={{ flexGrow: breakSec }}
          aria-hidden
        />
        <div
          className={cn("rounded-r-full", fill(2, stages[1].color, stages[1].ring), animate && "grow-x")}
          style={{ flexGrow: stage2Sec, animationDelay: animate ? "150ms" : undefined }}
        />
      </div>
      <div className="mt-3 flex gap-1.5">
        {stages.map(({ stage, sec, title, detail }, i) => (
          <div
            key={stage}
            className="min-w-0"
            style={{ flexGrow: sec + (i === 0 ? breakSec : 0), flexBasis: 0 }}
          >
            <p className="text-sm font-bold text-gambut">{title}</p>
            <p className="text-xs text-muted-foreground sm:text-sm">
              {detail}, {minutes(sec)} menit
            </p>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
        Setelah Tahap 1 selesai, Tahap 2 dimulai saat tim menekan Lanjut, atau otomatis setelah{" "}
        {minutes(breakSec)} menit.
      </figcaption>
    </figure>
  );
}
