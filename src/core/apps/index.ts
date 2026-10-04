import { notify } from "../../stores/notificationStore";
import { createSdk } from "../modules/sdk";
import { system } from "../system";
import { createInstaller } from "./installed";

/** The apps installed on this machine. */
export const apps = createInstaller({
  store: system,
  sdkFor: createSdk,
  report: (title, detail) => notify(title, detail, "warning"),
});
