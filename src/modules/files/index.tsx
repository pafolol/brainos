import { lazyModule } from "../../core/modules/lazyModule";
import logoSvg from "./reminders.svg?raw";
import { LogoArt, LogoIcon } from "../../components/ui/LogoArt";
import { defineModule } from "../../core/modules/registry";
import { openModule } from "../../core/shell/shell";
import { useReminders } from "./reminders/store";
import { searchReminders } from "./search";

export const filesModule = defineModule({
  id: "files",
  name: "Reminders",
  description: "Tasks, lists and dates",
  category: "explore",
  order: 40,
  accent: "#ff9f0a",
  icon: <LogoIcon svg={logoSvg} original />,
  component: lazyModule(() => import("./FilesApp")),
  artwork: <LogoArt svg={logoSvg} original />,
  search: (query) => {
    const { tasks, lists } = useReminders.getState();
    return searchReminders(tasks, lists, query, (task) => {
      const reminders = useReminders.getState();
      reminders.selectDate(task.date);
      reminders.selectList(task.listId);
      reminders.selectTask(task.id);
      openModule("files");
    });
  },
});
