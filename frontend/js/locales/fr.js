// French translations, keyed by the English source text (see i18n.js). One file per
// page, plus the shared shell and the labels the backend sends (always in English).
import common from "./fr/common.js";
import backend from "./fr/backend.js";
import cockpit from "./fr/cockpit.js";
import journal from "./fr/journal.js";
import activity from "./fr/activity.js";
import activityIntervals from "./fr/activity_intervals.js";
import profile from "./fr/profile.js";
import load from "./fr/load.js";
import sleep from "./fr/sleep.js";
import ml from "./fr/ml.js";
import lab from "./fr/lab.js";
import settings from "./fr/settings.js";
import publicEdition from "./fr/public.js";

export default Object.assign(Object.create(null), common, backend, cockpit, journal, activity, activityIntervals,
  profile, load, sleep, ml, lab, settings, publicEdition);
