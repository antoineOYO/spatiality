// =====================================================================
// SETTINGS - the only things you should need to change
// =====================================================================
const DATAPIPE_ID = "OQWq8icKJKsr";          // from pipe.jspsych.org
const PROLIFIC_COMPLETION_CODE = "C163CJ1R";      // from your Prolific study page
const N_TRIALS = null;                              // number of main trials. null = use all stimuli
                                                 // (items of repeated.json come IN ADDITION, each shown twice)

// Data is only sent to DataPipe once you've put a real experiment id above
const SAVE_ENABLED = DATAPIPE_ID !== "YOUR_DATAPIPE_ID";

// const PROMPT = "To what extent does the highlighted word describe a spatial layout you could experience through vision?";
// const SCALE_LABELS = ["Not at all<br>spatial", "Slightly<br>spatial", "Moderately<br>spatial", "Very<br>spatial", "Completely<br>spatial"];
const PROMPT = "To what extent does the highlighted word answer a question such as “WHERE?”, “TO WHERE?” or “WHERE FROM?”";
const SCALE_LABELS = ["Not at all", "Slightly", "Moderately", "Largely", "Completely"];

// =====================================================================
// SETUP
// =====================================================================
const jsPsych = initJsPsych();

// Prolific adds ?PROLIFIC_PID=...&STUDY_ID=...&SESSION_ID=... to the link.
// When testing without Prolific we invent a participant id.
const url_vars = jsPsych.data.urlVariables();
const participant_id = url_vars.PROLIFIC_PID || "test_" + Math.random().toString(36).slice(2, 8);

// These three columns are added to every row of the data
jsPsych.data.addProperties({
  participant_id: participant_id,
  study_id: url_vars.STUDY_ID || "",
  session_id: url_vars.SESSION_ID || "",
});

let instructions_html = "";        // filled in main()
let practice_items = [];           // filled in main()
let questionnaire_attempts = 0;    // how many times the questionnaire was submitted
let attention_passed = false;      // result of the last attention trap
let save_failed = false;           // set to true if DataPipe reports an error

// =====================================================================
// SMALL HELPERS
// =====================================================================
async function load(file, as_json = false) {
  const response = await fetch(file, { cache: "no-store" });
  if (!response.ok) throw new Error("Cannot load " + file);
  return as_json ? response.json() : response.text();
}

// For optional JSON files (practice.json, repeated.json): no file = empty list.
// A file that exists but contains a typo still raises an error.
async function load_optional(file) {
  const response = await fetch(file, { cache: "no-store" });
  if (!response.ok) return [];
  return response.json();
}

// The highlighted word: bold + underlined
function highlight(target) {
  return `<b><u>${target}</u></b>`;
}

function kwic_html(d) {
  return `<div class="kwic">${d.left_context} ${highlight(d.target)} ${d.right_context}</div>`;
}

// SPACE does the same as clicking the "Next" button.
// Used on every screen where the participant doesn't type text.
let space_handler = null;

function enable_space_shortcut() {
  space_handler = function (event) {
    if (event.code !== "Space" || event.repeat) return;
    const help_window = document.getElementById("help-overlay");
    if (help_window && !help_window.classList.contains("hidden")) return;   // help window is open
    event.preventDefault();
    document.getElementById("jspsych-survey-html-form-next").click();
  };
  document.addEventListener("keydown", space_handler);
}

function disable_space_shortcut() {
  document.removeEventListener("keydown", space_handler);
}

// A screen with some text: click "Next" or press SPACE
function text_screen(html) {
  return {
    type: jsPsychSurveyHtmlForm,
    html: `<div class="text-screen">${html}</div><p class="hint">Click Next or press SPACE to continue</p>`,
    button_label: "Next",
    on_load: enable_space_shortcut,
    on_finish: disable_space_shortcut,
  };
}

function check_stimuli(stimuli) {
  const required = ["left_context", "target", "right_context"];
  stimuli.forEach((item, i) => {
    const missing = required.filter((field) => !item.data || !(field in item.data));
    if (missing.length > 0) throw new Error(`Stimulus ${i + 1} is missing: ${missing.join(", ")}`);
  });
}

function check_examples(items) {
  items.forEach((item, i) => {
    const r = item.data && Number(item.data.rating);
    if (!(r >= 1 && r <= 5)) throw new Error(`Example ${i + 1} needs a "rating" between 1 and 5 in practice.json`);
    if (!item.data.feedback) throw new Error(`Example ${i + 1} needs a "feedback" text`);
  });
}

// The data we keep: ratings, self-evaluation
function get_csv() {
  return jsPsych.data.get()
    .filterCustom((trial) => ["questionnaire", "rating", "attention_check", "self_evaluation"].includes(trial.task))
    .ignore(["response", "stimulus", "plugin_version"])
    .csv();
}

// =====================================================================
// PRE-QUESTIONNAIRE (with the attention trap)
// =====================================================================
// The instructions say: "do NOT answer the education question, write
// 'I have read the instructions' in the comment box instead".
// So the education question is NOT required, and the trap is passed only if
// education is left empty AND the sentence is typed in the comment box.
const questionnaire = {
  type: jsPsychSurveyHtmlForm,
  preamble: "<h2>A few questions about you</h2>",
  html: `
    <p><label>At what age did you start learning English (years)?<br>
      <input name="age_english" type="number" min="0" max="99"></label></p>
    <p><label>State / country of residence<br>
      <input name="residence" type="text"></label></p>
    <p><label>Education level<br>
      <select name="education">
        <option value="">-- select --</option>
        <option>High School</option><option>Bachelor</option><option>Master</option>
        <option>PhD</option><option>Other</option>
      </select></label></p>
    <p><label>Comment box<br>
      <input name="comment" type="text"></label></p>`,
  button_label: "Continue",
  data: { task: "questionnaire" },
  on_finish: function (data) {
    questionnaire_attempts += 1;

    // ignore capitals, quotes, punctuation and extra spaces when checking the sentence
    const comment = data.response.comment.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
    const comment_ok = comment === "i have read the instructions";
    const education_empty = !data.response.education;
    attention_passed = comment_ok && education_empty;

    data.attempt = questionnaire_attempts;
    data.attention_passed = attention_passed;

    // We don't need the actual answers, just whether the trap was passed
    // data.age_english = data.response.age_english;
    // data.residence = data.response.residence;
    // data.education = data.response.education;
    // data.comment = data.response.comment;
    // Remove all questionnaire answers from the data
    delete data.response;
  },
};

// Shown only when the trap failed
const reread_message = {
  timeline: [text_screen("<h2>Attention check failed</h2><p>We need you to read the instructions again, entirely and carefully.</p>")],
  conditional_function: () => !attention_passed,
};

// =====================================================================
// RATING TRIAL
// =====================================================================
function rating_html(d, number, total, is_example) {
  const circles = SCALE_LABELS.map((label, i) => {
    // in an example: the expected circle is pre-selected and everything is locked
    const state = is_example
      ? (Number(d.rating) === i + 1 ? "checked disabled" : "disabled")
      : "required";
    return `
    <label class="choice">
      <input type="radio" name="rating" value="${i + 1}" ${state}>
      <span class="dot">${i + 1}</span>
      <span class="scale-label">${label}</span>
    </label>`;
  }).join("");

  const box = (flag) => is_example ? (d[flag] ? "checked disabled" : "disabled") : "";

  const label = is_example ? `Example ${number}/${total}` : `Item ${number}/${total}`;
  const top_bar = `<div class="top-bar">
      <span>${label}</span>
      <button type="button" id="help-btn" class="link-btn">${is_example ? "ⓘ Instructions" : "ⓘ Instructions and examples"}</button>
    </div>`;

  const feedback = is_example ? `<div class="feedback">${d.feedback}</div>` : "";
  const hint = is_example ? "Click Next or press SPACE to continue" : "Click Next or press SPACE to confirm";

  return `
    <div class="${is_example ? "example-mode" : ""}">
      ${top_bar}
      ${kwic_html(d)}
      <p class="question">${PROMPT}</p>
      ${feedback}
      <div class="scale">${circles}</div>
      <div class="flags">
        <label><input type="checkbox" name="knowledge" ${box("knowledge")}> requires additional knowledge (geographical, names of places, maps etc.)</label>
        <label><input type="checkbox" name="uncertain" ${box("uncertain")}> I am highly uncertain about my rating</label>
      </div>
      <p class="hint">${hint}</p>
    </div>`;
}

function rating_trial(item, number, total, is_example, repetition = 0, attention_check = 0) {
  return {
    type: jsPsychSurveyHtmlForm,
    html: rating_html(item.data, number, total, is_example),
    button_label: "Next",
    post_trial_gap: 400,
    data: {
      task: is_example ? "example" : attention_check ? "attention_check" : "rating",
      trial: number,
      stimulus_hash: item.data.hash,
      repetition: repetition,   // 0 = normal item, 1 / 2 = first / second showing of a repeated item
      attention_check: attention_check,   // 0 = normal item, 1 / 2 = first / second attention check
    },
    on_start: function () {
      if (!is_example) show_practice_tab();     // examples only once practice is finished
    },
    on_load: function () {
      document.getElementById("help-btn").addEventListener("click", open_help_window);
      enable_space_shortcut();
    },
    on_finish: function (data) {
      disable_space_shortcut();
      if (is_example) return;
      data.rating = Number(data.response.rating);
      data.knowledge = Boolean(data.response.knowledge);
      data.uncertain = Boolean(data.response.uncertain);
      data.response_time = Math.round(data.rt)
      // Attention check: passed if rating is 5 and both boxes are ticked. The study goes on either way.
      if (attention_check) data.check_passed = data.rating === 5 && data.knowledge && data.uncertain;
    },
  };
}

// function feedback_trial(item) {
//   return {
//     type: jsPsychSurveyHtmlForm,
//     html: `${kwic_html(item.data)}
//            <div class="feedback">${item.data.feedback}</div>
//            <p class="hint">Click Next or press SPACE to continue</p>`,
//     button_label: "Next",
//     data: { task: "feedback" },
//     on_load: enable_space_shortcut,
//     on_finish: disable_space_shortcut,
//   };
// }

// =====================================================================
// HELP WINDOW: opened with the (i) button in the top bar of each rating trial
// =====================================================================
function practice_summary_html() {
  return "<ul>" + practice_items.map((item) => `
    <li>${item.data.left_context} ${highlight(item.data.target)} ${item.data.right_context}
        <br><i>${item.data.feedback || ""}</i></li>`).join("") + "</ul>";
}

// The window is built once, before the experiment starts, and lives in <body>.
// Each rating trial has an (i) button in its top bar that opens it.
let help_opened_at = 0;

function setup_help_window() {
  const practice_tab = practice_items.length > 0
    ? `<button type="button" id="practice-tab" class="tab hidden" data-pane="pane-practice">Examples</button>`
    : "";

  document.body.insertAdjacentHTML("beforeend", `
    <div id="help-overlay" class="overlay hidden">
      <div class="overlay-card">
        <div class="tabs">
          <button type="button" class="tab active" data-pane="pane-instructions">Instructions</button>
          ${practice_tab}
        </div>
        <div id="pane-instructions" class="pane">${instructions_html}</div>
        <div id="pane-practice" class="pane hidden">${practice_summary_html()}</div>
        <button type="button" id="help-close" class="jspsych-btn">Close</button>
      </div>
    </div>`);

  const overlay = document.getElementById("help-overlay");

  document.getElementById("help-close").addEventListener("click", function () {
    overlay.classList.add("hidden");
  });

  // While the window is open, keys must not reach the experiment
  overlay.addEventListener("keydown", (event) => event.stopPropagation());

  overlay.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      overlay.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      overlay.querySelectorAll(".pane").forEach((p) => p.classList.toggle("hidden", p.id !== tab.dataset.pane));
    });
  });
}

function open_help_window() {
  help_opened_at = performance.now();
  document.getElementById("help-overlay").classList.remove("hidden");
  document.getElementById("help-close").focus();
}

function show_practice_tab() {
  const tab = document.getElementById("practice-tab");
  if (tab) tab.classList.remove("hidden");
}

// =====================================================================
// END: self-evaluation -> save data -> thank-you screen
// =====================================================================
// One 1-5 question: circles with a label under the first and the last one
function scale_question(name, question, low_label, high_label) {
  const circles = [1, 2, 3, 4, 5].map((value) => `
    <label class="choice">
      <input type="radio" name="${name}" value="${value}" required>
      <span class="dot">${value}</span>
      <span class="scale-label">${value === 1 ? low_label : value === 5 ? high_label : ""}</span>
    </label>`).join("");
  return `<p class="question">${question}</p><div class="scale compact">${circles}</div>`;
}

// Final questions: 3 required scales + an optional comment
const self_evaluation = {
  type: jsPsychSurveyHtmlForm,
  preamble: "<h2>Last questions</h2>",
  html:
    scale_question("difficulty", "How difficult was the task overall?", "Very easy", "Very difficult") +
    scale_question("confidence", "How confident are you in your ratings?", "Not at all confident", "Completely confident") +
    scale_question("clarity", "How clear were the instructions?", "Very unclear", "Very clear") +
    `<p class="question">Any comment? (optional)</p>
     <textarea name="final_comment" rows="4" class="free-text"></textarea>`,
  button_label: "Finish",
  data: { task: "self_evaluation" },
  on_finish: function (data) {
    data.task_difficulty = Number(data.response.difficulty);
    data.confidence = Number(data.response.confidence);
    data.instructions_clarity = Number(data.response.clarity);
    data.final_comment = data.response.final_comment;
  },
};

// Sends the data to DataPipe. This happens BEFORE the thank-you screen.
const save_data = {
  type: jsPsychPipe,
  action: "save",
  experiment_id: DATAPIPE_ID,
  filename: participant_id + ".csv",
  data_string: get_csv,
  on_finish: function (data) {
    if (data.success === false) save_failed = true;
  },
};

// Last screen: Prolific code + how to quit. No key leaves this screen.
const thank_you = {
  type: jsPsychHtmlKeyboardResponse,
  stimulus: function () {
    const warning = save_failed
      ? `<div class="warning">Your answers may not have been saved correctly.
         Please still submit the code below on Prolific, and send us a message through Prolific.</div>`
      : "";
    return `
      <div class="text-screen">
        <h2>Thank you for participating!</h2>
        ${warning}
        <p>Your completion code for Prolific is:</p>
        <div class="code-box">
          <span>${PROLIFIC_COMPLETION_CODE}</span>
          <button type="button" id="copy-btn" class="link-btn">Copy</button>
        </div>
        <p class="hint">Please keep this page open until you have submitted the code on Prolific.</p>
      </div>`;
  },
  choices: "NO_KEYS",
  data: { task: "thank_you" },
  on_load: function () {
    const display = jsPsych.getDisplayElement();

    const copy_button = display.querySelector("#copy-btn");
    copy_button.addEventListener("click", function () {
      navigator.clipboard.writeText(PROLIFIC_COMPLETION_CODE).then(function () {
        copy_button.textContent = "Copied ✓";
      });
    });

    // Testing without Prolific: show the collected data under the screen
    if (!url_vars.PROLIFIC_PID) {
      display.insertAdjacentHTML("beforeend",
        `<h3>Test mode: collected data</h3><pre class="data-dump">${get_csv()}</pre>`);
    }
  },
};

// =====================================================================
// TIMELINE
// =====================================================================

// An attention check looks like a regular item: the sentence asks for a specific answer
function attention_check_item(number) {
  return {
    data: {
      hash: "attention_check_" + number,
      left_context: "Warning !!! this is an attention check. Please provide a rating of 5 (Completely) and tick both checkboxes.",
      target: "---",
      right_context: "",
    },
  };
}

// Main trials in random order, with the repeated items mixed in twice:
// a first showing around 1/4 of the way, a second one around 3/4 of the way.
// An attention check comes right after the repeated items of each of the two passes.
function build_main_list(stimuli, repeated) {
  const main_items = jsPsych.randomization.shuffle(stimuli).slice(0, N_TRIALS || stimuli.length);
  const list = main_items.map((item) => ({ item: item, repetition: 0 }));

  [0.25, 0.75].forEach(function (fraction, pass) {
    const mark = Math.round(list.length * fraction);
    const spread = Math.round(list.length * 0.05);   // "approximately": +/- 5% of the experiment
    repeated.forEach(function (item) {
      const position = Math.max(0, mark + jsPsych.randomization.randomInt(-spread, spread));
      list.splice(position, 0, { item: item, repetition: pass + 1 });
    });
    // attention check: right after the last repeated item of this pass
    // (if there are no repeated items, it goes at the 1/4 or 3/4 mark)
    let last = mark - 1;
    list.forEach(function (entry, i) {
      if (entry.repetition === pass + 1) last = i;
    });
    list.splice(last + 1, 0, { item: attention_check_item(pass + 1), repetition: 0, attention_check: pass + 1 });
  });

  return list;
}

function build_timeline(welcome_html, stimuli, repeated) {
  const timeline = [];

  timeline.push(text_screen(welcome_html));

  // Instructions + questionnaire: repeated until the attention trap is passed
  timeline.push({
    timeline: [text_screen(instructions_html), questionnaire, reread_message],
    loop_function: () => !attention_passed,
  });

    // Examples
  if (practice_items.length > 0) {
    timeline.push(text_screen("<h2>Let's start with a few examples.</h2><p>For each one, you will see the sentence together with the expected rating and checkboxes, and a short explanation.</p>"));
    practice_items.forEach(function (item, i) {
      timeline.push(rating_trial(item, i + 1, practice_items.length, true));
    });
    timeline.push(text_screen("<h2>Examples completed.</h2><p>Next comes the main experiment.</p>"));
  }

  // Main experiment
  const main_list = build_main_list(stimuli, repeated);
  main_list.forEach(function (entry, i) {
    timeline.push(rating_trial(entry.item, i + 1, main_list.length, false, entry.repetition, entry.attention_check));
  });

  timeline.push(self_evaluation);
  timeline.push({ timeline: [save_data], conditional_function: () => SAVE_ENABLED });
  timeline.push(thank_you);

  return timeline;
}

async function main() {
  const welcome_html = await load("welcome.html");
  instructions_html = await load("instructions.html");
  const stimuli = await load("input.json", true);
  practice_items = await load_optional("practice.json");
  const repeated = await load_optional("repeated.json");

  check_stimuli(stimuli);
  check_stimuli(repeated);
  check_stimuli(practice_items);
  check_examples(practice_items); 
  // practice_items = jsPsych.randomization.shuffle(practice_items);
  setup_help_window();
  jsPsych.run(build_timeline(welcome_html, stimuli, repeated));
}

main().catch(function (error) {
  document.body.innerHTML = `<p style="padding:2em">Error: ${error.message}</p>`;
});