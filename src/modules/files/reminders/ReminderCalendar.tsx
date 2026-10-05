import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { useEffect, useState } from "react";
import { FocusButton } from "../../../components/ui/controls";
import { localDateKey, todayKey } from "./model";

const MONTH_FORMAT = new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" });
const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];

function mondayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

export function ReminderCalendar({ selectedDate, onChoose }: { selectedDate: string; onChoose: (date: string) => void }) {
  const [month, setMonth] = useState(() => {
    const [year, monthNumber] = selectedDate.split("-").map(Number);
    return new Date(year, monthNumber - 1, 1);
  });

  useEffect(() => {
    const [year, monthNumber] = selectedDate.split("-").map(Number);
    setMonth(new Date(year, monthNumber - 1, 1));
  }, [selectedDate]);

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(month.getFullYear(), month.getMonth(), 1 - mondayIndex(first));
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
    return { date, key: localDateKey(date), inMonth: date.getMonth() === month.getMonth() };
  });
  const today = todayKey();

  return (
    <section className="panel mx-auto w-full max-w-[47rem] p-6 md:p-8" aria-label="Calendario para elegir fecha">
      <div className="mb-5 grid min-w-0 grid-cols-2 gap-3">
        <h2 className="col-span-2 min-w-0 text-center font-display text-[1.5rem] font-semibold capitalize text-text">
          {MONTH_FORMAT.format(month)}
        </h2>
        <FocusButton id="reminders.calendar.year.previous" label="Año anterior" icon={<ChevronsLeft />} onSelect={() => setMonth((date) => new Date(date.getFullYear() - 1, date.getMonth(), 1))} className="!min-w-0 !justify-center !px-3 !text-[0.92rem]" />
        <FocusButton id="reminders.calendar.month.previous" label="Mes anterior" icon={<ChevronLeft />} onSelect={() => setMonth((date) => new Date(date.getFullYear(), date.getMonth() - 1, 1))} className="!min-w-0 !justify-center !px-3 !text-[0.92rem]" />
        <FocusButton id="reminders.calendar.month.next" label="Mes siguiente" icon={<ChevronRight />} onSelect={() => setMonth((date) => new Date(date.getFullYear(), date.getMonth() + 1, 1))} className="!min-w-0 !justify-center !px-3 !text-[0.92rem]" />
        <FocusButton id="reminders.calendar.year.next" label="Año siguiente" icon={<ChevronsRight />} onSelect={() => setMonth((date) => new Date(date.getFullYear() + 1, date.getMonth(), 1))} className="!min-w-0 !justify-center !px-3 !text-[0.92rem]" />
      </div>

      <div className="grid grid-cols-7 gap-2 text-center text-[0.9rem] font-semibold text-faint">
        {WEEKDAYS.map((weekday, index) => <span key={`${weekday}-${index}`} className="py-2">{weekday}</span>)}
        {days.map(({ date, key, inMonth }) => (
          <FocusButton
            key={key}
            id={`reminders.calendar.day.${key}`}
            label={date.getDate()}
            onSelect={() => onChoose(key)}
            active={key === selectedDate}
            className={`!min-h-[3.1rem] !justify-center !px-1 ${inMonth ? "" : "opacity-40"} ${key === today ? "!border-[color-mix(in_srgb,var(--accent)_60%,white)]" : ""}`}
          />
        ))}
      </div>

      <div className="mt-5 flex justify-between gap-3">
        <p className="self-center text-[0.95rem] text-muted">Elige un día; puedes cambiar de mes o año.</p>
        <FocusButton id="reminders.calendar.today" label="Ir a hoy" onSelect={() => onChoose(today)} />
      </div>
    </section>
  );
}
