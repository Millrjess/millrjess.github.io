/* New Chapter GLP-1 Tracker™ support agent. © 2026 Jessica A. Miller. All rights reserved.
   Description: in-app support answers from settled guidance. Keywords: GLP-1 tracker, Zepbound tracker, protein, fiber, shot tracker, records on your device, Jessica A. Miller */
/*
 * New Chapter GLP-1 Tracker: support chat agent.
 * Copyright (c) 2026 Jessica A. Miller. All rights reserved.
 *
 * Step 3 of the support automation scope (December 3, 2026 draft, setup
 * December 5, 2026). The support agent is a separate surface from the
 * Wellness Companion: the Companion coaches, the support agent covers
 * the app, subscriptions, and accounts.
 *
 * Design, and why the agent runs in the app with no server route:
 * - Every answer comes from a fixed knowledge base drawn only from the
 *   approved sources: the in-app Help content, the sales page FAQ, the
 *   Terms of Service, the Privacy Policy, and the settled pricing
 *   ($4.99 a month or $34.99 a year, a 30-day free trial on each where Play offers the trial, store-only
 *   billing). The agent matches a question to a source answer and never
 *   generates text, so the agent cannot invent an answer.
 * - A question outside the sources is passed to Jessica, with the
 *   support email shown. Escalation-only topics (refund decisions,
 *   chargebacks, legal questions, privacy-deletion disputes, press,
 *   angry or distressed customers, and every health or medical
 *   question) are screened before the knowledge base and never get a
 *   substantive answer from the agent.
 * - The agent holds no access to the user's health entries. The chat
 *   reads only the words the user types into the support chat.
 * - Escalations reach Jessica through the existing email triage: the
 *   chat offers an email button that starts a message to
 *   help@millerwebcare.com carrying the question, so the step 1 triage
 *   classifies and drafts like any other support mail.
 * - No response-time promise is stated anywhere in the agent's words.
 * - Escalation and boundary wording matches the approved support
 *   reply templates of December 5, 2026 (template 8, medical
 *   boundary; template 9, general escalation acknowledgement;
 *   template 10, angry or distressed acknowledgement), the same
 *   templates the email triage auto-sends from.
 *
 * Signature slimming (Jessica, December 5, 2026): replies sign as
 * New Chapter GLP-1 Tracker support, and the automated disclosure
 * appears once per surface: in the chat header on this surface, and
 * in the escalation wordings' single prepared-by line, matching the
 * approved templates. The access answers in this file were revised
 * in the same pass that removed the access-code flow (v019): access
 * runs on the subscription through Connect Companion.
 */
(function (global) {
  "use strict";

  var SUPPORT_EMAIL = "help@millerwebcare.com";

  var GREETING = "Hello, and welcome to support for New Chapter GLP-1 Tracker. " +
    "The support chat answers questions about the app, your subscription, and your account, " +
    "using only the Help content, the FAQ, the Terms, and the Privacy Policy. " +
    "Ask a question, or tap a topic below.";

  /* ---------- Fixed reply texts (approved sources only) ---------- */

  /* Escalation and boundary wording matches the approved support
   * reply templates of December 5, 2026: template 8 (medical
   * boundary), template 9 (general escalation acknowledgement), and
   * template 10 (angry or distressed acknowledgement), carried into
   * chat wording. The flag line stays because the chat hands
   * escalations to Jessica through the email triage. */
  var ESCALATION_CORE = "Your message needs Jessica's own review, and the message has been flagged for her with its full text. " +
    "This reply was prepared by automated support help. You can also email " + SUPPORT_EMAIL + ".";

  var TEXT = {
    medical: "Support cannot answer medical questions, including questions about doses, side effects, or whether to take a dose. " +
      "Those questions belong with the prescriber or care team who knows your case. " +
      "The GLP-1 Tracker records your doses and symptoms so you can show your care team a clear history at your next visit. " +
      "Your message is flagged for Jessica, who reads flagged messages herself. " +
      "You can also email " + SUPPORT_EMAIL + ".",
    urgent: "This sounds urgent, and the support chat cannot help with urgent medical needs. " +
      "Contact your healthcare team or emergency services now. " +
      "Support cannot answer medical questions, and those questions belong with the prescriber or care team who knows your case. " +
      "Your message is flagged for Jessica.",
    distress: "Please reach out for support right away. " +
      "In the United States, call or text 988 for the Suicide and Crisis Lifeline, at any hour. " +
      "Your message has been flagged for Jessica's own review with its full text, because a message like yours deserves a person, not a form reply.",
    angry: "Thank you for telling us directly. " +
      "Your message has been flagged for Jessica's own review with its full text, because a message like yours deserves a person, not a form reply. " +
      "This reply was prepared by automated support help. You can also email " + SUPPORT_EMAIL + ".",
    legal: "Legal questions need Jessica's own review, and the support chat cannot answer them here. " + ESCALATION_CORE,
    press: "Press questions need Jessica's own review, and the support chat cannot answer them here. " + ESCALATION_CORE,
    privacyDispute: "A privacy dispute needs Jessica's own review, and the support chat cannot settle one here. " + ESCALATION_CORE + " " +
      "The Privacy Policy explains what data the GLP-1 Tracker holds and the choices you have.",
    chargeback: "A charge dispute needs Jessica's own review, and the support chat cannot settle a dispute here. " + ESCALATION_CORE,
    refundDemand: "Google Play decides refund requests for purchases made in Google Play. " +
      "You can request a refund in the Play Store app under Payments and subscriptions, then Budget and order history, by choosing the purchase and selecting Report a problem. " +
      "The Apple App Store decides refund requests for purchases made there. " +
      "Refund decisions beyond the store path need Jessica's own review, and your message has been flagged for her with its full text. " +
      "You can also email " + SUPPORT_EMAIL + ".",
    identity: "The support chat is automated help for New Chapter GLP-1 Tracker, answering from the Help content, the FAQ, the Terms, and the Privacy Policy. " +
      "Jessica reads every flagged message herself.",
    human: "A person can pick your question up from here. " +
      "Your message needs Jessica's own review, and the message has been flagged for her with its full text. " +
      "You can also email " + SUPPORT_EMAIL + ", and email is the surest way to reach her.",
    bug: "Thank you for reporting a problem. The support chat cannot fix a bug here, so your report is flagged for Jessica. " +
      "A phone model and the app version help her most. The email button below starts an email where you can add those details. " +
      "Please do not send screenshots of your health entries, and never send a password.",
    feedback: "Thank you for the feedback. Feedback goes to Jessica, who reads flagged messages herself. " +
      "You can also email " + SUPPORT_EMAIL + ".",
    fallback: "That question falls outside the Help content, the FAQ, the Terms, and the Privacy Policy, and the support chat does not guess at an answer. " +
      "Your question needs Jessica's own review, and the question has been flagged for her with its full text. " +
      "You can also email the question to " + SUPPORT_EMAIL + ".",
    coach: "Progress questions belong with the Companion, your AI coach in the Companion tab. " +
      "The Companion answers in clear language with encouragement, never medical advice. " +
      "The support chat covers the app, your subscription, and your account."
  };

  /* ---------- Knowledge base (approved sources only) ----------
   * Each intent carries the source the answer rests on. Patterns are
   * matched against the normalized message; weights sum, and an intent
   * needs a score of 2 or more to answer. */

  var KB = [
    {
      id: "trial", source: "Settled pricing and Terms",
      patterns: [[/free trial/, 3], [/trial/, 2], [/try (it|the app|before)/, 2], [/charged/, 1]],
      text: "Each plan starts with a 30-day free trial where Google Play offers the trial on the purchase sheet. " +
        "The store where you subscribe, Google Play or the App Store, shows the trial end date and the first charge date before you confirm. " +
        "Cancel in the store before the trial ends and you will not be charged. " +
        "After the trial, the plan you chose runs at $4.99 a month or $34.99 a year until you cancel. The purchase sheet shows the exact plan, trial, and price before you confirm."
    },
    {
      id: "cancel", source: "Terms, Cancelling; sales page FAQ",
      patterns: [[/cancel/, 3], [/unsubscribe/, 3], [/stop (my |the )?subscription/, 3], [/end (my |the )?subscription/, 2]],
      text: "You cancel in the store where you subscribed. " +
        "In Google Play, open your profile picture, then Payments and subscriptions, then Subscriptions, and cancel the subscription there. " +
        "In the App Store, open Settings, tap your name, then Subscriptions, and cancel the subscription there. " +
        "Cancellation takes effect at the end of your paid period. You keep access until then, and you are not charged again."
    },
    {
      id: "resubscribe", source: "Help, How to resubscribe",
      patterns: [[/resubscrib/, 3], [/re ?subscribe/, 3], [/renew (my |the )?subscription/, 2], [/restart (my |the )?subscription/, 2], [/subscription (has )?(ended|expired|lapsed)/, 2]],
      text: "Resubscribe in the store where your subscription began: Google Play today. The Apple App Store release is planned for February 2027. The subscription reconnects the Companion on its own, and there is no key to enter. The steps stand in Help, under How to resubscribe."
    },
    {
      id: "refundPolicy", source: "Terms, Refunds",
      patterns: [[/refund/, 2], [/money back/, 2], [/get my money/, 1]],
      text: "Refunds follow the rules of the store where you subscribed. " +
        "Google Play and the Apple App Store each handle refund requests for subscriptions bought in that store, and refund requests go to the store. " +
        "For subscription, cancellation, or refund help, email " + SUPPORT_EMAIL + "."
    },
    {
      id: "manage", source: "Terms, Cancelling",
      patterns: [[/manage (my |the )?subscription/, 3], [/change (my |the )?(plan|subscription)/, 3], [/switch (to |from )?(monthly|annual|yearly)/, 3], [/renew/, 2], [/subscription settings/, 2], [/change plan/, 3]],
      text: "Subscription changes happen in the store where you subscribed. " +
        "In Google Play, open your profile picture, then Payments and subscriptions, then Subscriptions. " +
        "In the App Store, open Settings, tap your name, then Subscriptions. " +
        "The store screens show your current plan, your renewal date, and the plan choices the store offers."
    },
    {
      id: "price", source: "Settled pricing; Terms, Price",
      patterns: [[/how much/, 2], [/price/, 2], [/cost/, 2], [/per month/, 1], [/per year/, 1], [/subscription (fee|price|cost)/, 3], [/is (it|the app|this) free/, 3], [/free version/, 2], [/how do i (pay|subscribe)/, 3]],
      text: "The GLP-1 Tracker costs $4.99 a month or $34.99 a year, each plan with a 30-day free trial where Google Play offers the trial on the purchase sheet. " +
        "Subscriptions are sold only in the app stores: Google Play, with the Apple App Store release planned for February 2027. " +
        "The free demo shows the GLP-1 Tracker with sample data, with no sign-in and no credit card."
    },
    {
      id: "connectCompanion", source: "Terms, Connecting the Companion; Help, Connecting the Companion",
      patterns: [[/access code/, 3], [/\bcode\b/, 1], [/connect (to )?(the |my )?companion/, 3], [/companion key/, 3], [/connect.*(does not|doesn't|won't|not) work/, 3], [/enter.*code/, 2], [/where.*code/, 2]],
      text: "Access runs on your subscription. Subscribe in the app first, then open Settings and tap Connect Companion, and the app checks your subscription with the store. " +
        "Store subscribers need no key: the subscription is the credential. " +
        "An access key provided for review or support can be entered in Settings under Wellness Companion access. " +
        "Access codes are retired: the app no longer asks for a 6-digit code."
    },
    {
      id: "signIn", source: "Terms, What happens when you cancel; Terms, Connecting the Companion",
      patterns: [[/sign ?in/, 2], [/log ?in/, 2], [/locked out/, 3], [/app (is )?locked/, 2], [/subscribe screen/, 2], [/does not recognize/, 2], [/not recognized/, 2], [/access (is )?gone/, 2]],
      text: "The GLP-1 Tracker checks your subscription with the store where you subscribed. " +
        "First, open the store app and confirm the subscription shows as active under your account, then reopen the GLP-1 Tracker. " +
        "When a paid period ends, the Companion, the Kitchen depth, and Seasons pause, and logging and your records never do: reading, search, every export, backup, restore of your own backup, and delete stay open forever, and rest, breathing and meditation stay open too, because kindness is not logging. Resubscribe anytime in the store and the same records stand in the same place. " +
        "For Companion access after subscribing, open Settings and tap Connect Companion. " +
        "If the GLP-1 Tracker still shows the subscribe screen, email " + SUPPORT_EMAIL + "."
    },
    {
      id: "backup", source: "Sales page FAQ; Help, Back up",
      patterns: [[/back ?up/, 3], [/download (a |my )?copy/, 2], [/save (a )?copy of/, 2], [/new phone/, 1], [/change phones/, 2]],
      text: "In Settings, under Backup and restore, tap Download backup. " +
        "The app also keeps a copy inside the app and makes automatic copies. " +
        "A backup saves a copy on your device. A backup does not send your data anywhere. " +
        "Download a backup regularly, and before you change phones."
    },
    {
      id: "restore", source: "Help, Restore; sales page FAQ",
      patterns: [[/restore/, 3], [/move.*(new phone|entries)/, 2], [/transfer/, 2], [/got a new phone/, 2]],
      text: "In Settings, under Backup and restore, tap Restore backup, then pick your backup file. " +
        "On an iPhone, pick On My iPhone or Downloads. You can also restore from a copy kept inside the app. " +
        "Entries do not move between phones on their own, so a backup is the way to carry your entries to a new device."
    },
    {
      id: "deleteData", source: "Privacy Policy, Your rights",
      patterns: [[/delete (my |all )?(data|entries|account|information)/, 3], [/erase/, 2], [/remove my (data|information)/, 3], [/wipe/, 2]],
      text: "You can delete all your app data at any time in Settings, with Delete tracking data on this device. " +
        "Deleting removes your entries, settings, goals, chat history, and the backups saved in the app on the device, and the deletion cannot be undone. Your Companion access stays connected, and saved Companion memory stays saved unless you remove the memory with Forget me. " +
        "Your subscription itself is managed in the store where you subscribed. " +
        "For anything New Chapter holds about you outside the app, email " + SUPPORT_EMAIL + "."
    },
    {
      id: "privacy", source: "Privacy Policy; sales page FAQ",
      patterns: [[/private/, 2], [/privacy/, 2], [/where.*(data|entries|information) (live|stored|kept|go)/, 3], [/who can see/, 3], [/see my (entries|data)/, 3], [/sell/, 1], [/ads/, 1], [/data (live|stored|kept)/, 2]],
      text: "The demo runs on your device with sample data. No Companion message leaves your device in the demo, the sample replies are pre-written, and Companion Memory is not active here. " +
        "In the full GLP-1 Tracker, your tracking records stay on your device and no one at New Chapter can see your entries. When you message the Companion, your message goes to Cloudflare for a reply. A summary goes along only where you turned that choice on in Settings, under Companion memory, and the choice starts off. " +
        "Where the choice stands on, the summary holds your medication, dose, and shot day, today's protein logged against your target, movement minutes, and water, your latest weight and change since starting, and recent side effects from the last 30 days, up to five, each symptom and severity. The Companion may also use your saved goals and note where Companion Memory stands on. Your name and allergens never go. " +
        "We never sell your data, and the GLP-1 Tracker shows no ads. The Privacy Policy carries the full detail."
    },
    {
      id: "platforms", source: "Terms, Price; sales page FAQ",
      patterns: [[/iphone/, 2], [/ios/, 2], [/android/, 2], [/google play/, 1], [/app store/, 1], [/which phones/, 3], [/available/, 1], [/when.*(launch|available|out)/, 2], [/download the app/, 2]],
      text: "The GLP-1 Tracker launches on Google Play from December to early January, at $4.99 a month or $34.99 a year. The Apple App Store release is planned for February 2027. " +
        "The demo is free to try in a browser, with sample data and no sign-in."
    },
    {
      id: "medicines", source: "Sales page FAQ; Terms, Trademarks",
      patterns: [[/zepbound/, 1], [/mounjaro/, 1], [/wegovy/, 1], [/ozempic/, 1], [/which (medicine|medication|drug)/, 3], [/other (medicines|medications)/, 2], [/my medication/, 1], [/works with/, 1]],
      text: "The GLP-1 Tracker works with Zepbound, Mounjaro, Wegovy, Ozempic, and other GLP-1 medications. " +
        "You enter your own medication and dose in Settings, and you set your shot day there too."
    },
    {
      id: "companionMemory", source: "Terms, Companion Memory; Privacy Policy",
      patterns: [[/memory/, 2], [/remember/, 2], [/forget me/, 3], [/what.*companion (knows|remembers)/, 3]],
      text: "Companion Memory is not active in this demo, because the demo Companion is not connected and no message leaves your device here. " +
        "In the full GLP-1 Tracker, Companion Memory is optional and off by default. If you turn Companion Memory on, Companion Memory stores your goals in your words and a note in your words, and nothing else. Your name and allergens stay in your Settings on your device and never go with a Companion message. " +
        "A summary goes with a Companion message only where you turned that choice on in Settings, under Companion memory, and the choice starts off. " +
        "Where the choice stands on, the summary holds your medication, dose, and shot day, today's protein logged against your target, movement minutes, and water, your latest weight and change since starting, and recent side effects from the last 30 days, up to five, each symptom and severity. " +
        "Forget me in Settings, under Your Companion, deletes the saved memory, and turning Memory off deletes the stored profile."
    },
    {
      id: "companionInfo", source: "Terms, The Wellness Companion; Help video, Companion",
      patterns: [[/companion/, 1], [/ai coach/, 3], [/coach/, 1], [/how many messages/, 3], [/message (limit|cap)/, 3], [/40 messages/, 3]],
      text: "In this demo the Companion answers with 3 pre-written sample replies, on your device, not the live AI. " +
        "In the full GLP-1 Tracker, the Companion is your personal AI coach in the Companion tab, answering in clear language with encouragement, never medical advice, with messages capped at 40 a day. " +
        "A summary goes with your message only where you turned that choice on in Settings, under Companion memory, and the choice starts off. The summary holds your medication, dose, and shot day, today's protein logged against your target, movement minutes, and water, your latest weight and change since starting, and recent side effects from the last 30 days, up to five, each symptom and severity. The Companion may also use your saved goals and note where Companion Memory stands on. Your name and allergens never go. " +
        "The Companion is separate from the support chat: the Companion coaches your journey, and the support chat covers the app, your subscription, and your account."
    },
    {
      id: "logShot", source: "Help videos, Today and Shots",
      patterns: [[/log.*shot/, 3], [/record.*shot/, 3], [/track.*shot/, 2], [/shot.*history/, 2], [/shot reminder/, 3]],
      text: "Tap Log shot on Today, or open the Shots tab. The dose is already filled in from your Settings. " +
        "Check the details, then save. Your shot history stays on the Shots tab. " +
        "The Shot reminder button on the Shots tab adds a weekly reminder to your phone calendar. The reminder lives in your calendar, so change or remove the reminder there. Where your shot day changes, Settings offers a new reminder to download."
    },
    {
      id: "logWeight", source: "Help video, Weight",
      patterns: [[/log.*(weight|weigh)/, 3], [/record.*weight/, 3], [/weigh ?in/, 3], [/weight chart/, 2], [/track.*weight/, 2]],
      text: "Open the Weight tab, then tap Log weigh-in. Enter your weight and tap Save. " +
        "The Weight chart shows your trend from your starting weight to today."
    },
    {
      id: "logFood", source: "Shipped food logging features; Help video, Kitchen",
      patterns: [[/log.*food/, 3], [/add.*food/, 2], [/record.*(food|meal)/, 3], [/barcode/, 3], [/search.*food/, 2]],
      text: "From Today, open Log food for the day and the meal. " +
        "Search for a food by name or scan a barcode. " +
        "Search results and Your foods fill the form for your check before you tap Save, and food typed by hand saves the same way. " +
        "A barcode is cross-checked in FatSecret and Open Food Facts. A scan fills the form and logs nothing on its own: check the food and the values against the package label, then tap Log this food. A disagreement between the databases, a missing macro, or an implausible record holds the filled form with the reason named, and the label governs. A record with only per 100 g values, or an allergen warning, waits for your check the same way. " +
        "Records and estimates may be wrong, so check the entry against the package label, and edit the entry, or undo a barcode entry, where the values miss. " +
        "Your foods and your recent foods stay in the app for quick logging next time."
    },
    {
      id: "sideEffectLog", source: "Help video, Side Effects",
      patterns: [[/log.*(side effect|symptom)/, 3], [/record.*(side effect|symptom)/, 3], [/track.*(side effect|symptom)/, 2], [/side effects? tab/, 2]],
      text: "Open the Side Effects tab, then tap Log side effect. Add the symptom and the severity, then save. " +
        "Your notes stay in one list, ready to share with your prescribing doctor. " +
        "For questions about a symptom itself, your prescriber is the right person to ask."
    },
    {
      id: "journal", source: "Help video, Journal",
      patterns: [[/journal/, 3], [/diary/, 2], [/mood/, 1], [/write.*entry/, 2]],
      text: "Tap More, then Journal, then New Entry. Pick a mood, write a few words about the day, and save the entry. " +
        "Entries stay grouped by month, so you can find an entry any time."
    },
    {
      id: "recipes", source: "Help video, Kitchen",
      patterns: [[/recipe/, 2], [/kitchen/, 2], [/shopping list/, 3], [/cook/, 1]],
      text: "Open the Kitchen tab to browse 236 recipes, 209 meals and snacks plus 27 mocktails, dressings, marinades, and spices, and tap a recipe to see the recipe. " +
        "Save a recipe for later, make your own version of a recipe, and add ingredients to your shopping list from the recipe. " +
        "The Kitchen also holds your recipes and your shopping list."
    },
    {
      id: "settingsGoals", source: "Help video, Settings; sales page FAQ",
      patterns: [[/goal/, 2], [/target/, 1], [/water (goal|target)/, 3], [/protein (goal|target)/, 3], [/settings/, 1], [/shot day/, 2], [/change.*(goal|dose|medication|shot day)/, 2], [/set my/, 1]],
      text: "Open Settings to set your medication, dose, and shot day, and your goals for water, protein, movement, and goal weight. " +
        "Settings save as each field changes, so there is no Save button to tap. " +
        "The water goal lives in Settings too, and hydration needs vary, so follow any guidance from your healthcare professional."
    },
    {
      id: "doctorSummary", source: "Terms, What the app is; doctor summary sheet",
      patterns: [[/doctor/, 2], [/clinician/, 2], [/summary/, 2], [/appointment/, 1], [/visit/, 1]],
      text: "The GLP-1 Tracker builds a simple summary of your weight, shots, and side effects to show your clinician. " +
        "Open the summary with Doctor visit summary on the Shots tab, then copy, download, or save the summary as a PDF and send the summary through your medical portal. " +
        "The summary is not medical advice."
    },
    {
      id: "archiveFood", source: "Help, Archive",
      patterns: [[/archive/, 3], [/archived foods/, 3], [/hide a food/, 2]],
      text: "In Your foods, tap Archive to move a food out of the list. " +
        "Tap Archived foods to see archived foods, Restore to bring a food back, or the x to delete a food for good. " +
        "Archiving never deletes a food."
    }
  ];

  /* ---------- Screening (runs before the knowledge base) ---------- */

  function normalize(text) {
    return String(text || "").toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
  }

  function has(re, text) { return re.test(text); }

  // Operating the app about a health noun is a how-to, not a health
  // question: "log a side effect" must reach the how-to answer.
  function appOperationFrame(t) {
    if (/\b(log|record|track|enter|add|note|save|edit|delete|remove|archive)\b[^.?!]{0,24}\b(shot|injection|weight|weigh-in|food|meal|water|side effect|symptom|mood|journal|protein|recipe)\b/.test(t)) return true;
    // Dose, medication, and shot day are fields the user sets in
    // Settings, so a Settings question about them is a how-to.
    if (/\bsettings\b/.test(t) && /\b(dose|medication|shot day|goal|target)\b/.test(t)) return true;
    return false;
  }

  function screenMedical(t) {
    if (appOperationFrame(t)) return null;
    if (/\b(can't breathe|cannot breathe|chest pain|allergic reaction|fainted|passed out|emergency|anaphyla)/.test(t)) return "urgent";
    var medical = [
      /\b(increase|raise|lower|reduce|skip|missed|double up|stop|quit|change)\b[^.?!]{0,25}\b(dose|dosage|shot|injection|medication|medicine|mg)\b/,
      /\b(dose|dosage)\b[^.?!]{0,25}\b(increase|raise|lower|reduce|skip|change|right|correct|too high|too low)\b/,
      /\b\d+(\.\d+)?\s?mg\b[^.?!]{0,30}\b(right|correct|enough|too much|safe|should)\b/,
      /\bshould i\b[^.?!]{0,40}\b(dose|shot|injection|medication|medicine|mg|eat|drink|exercise|take)\b/,
      /\b(is it|is this)\s+(safe|normal|ok|okay|dangerous)\b/,
      /\b(pregnant|pregnancy|breastfeeding|breast feeding)\b/,
      /\b(interact|interaction|take (it|this|the shot) with|mix (it|this) with)\b/,
      /\bi (feel|felt|am feeling|have been feeling|keep getting|have|had)\b[^.?!]{0,30}\b(nausea|nauseous|dizzy|dizziness|vomit|diarrhea|constipat|headache|heartburn|stomach pain|stomach ache|pain|fatigue|exhausted|sick|bloated|reflux)\b/,
      /\b(nausea|vomiting|diarrhea|constipation|heartburn|dizziness)\b[^.?!]{0,30}\b(help|stop|normal|worried|bad|do about|get rid)\b/,
      /\b(stop|reduce|ease|treat|cure|fix|get rid of|help with)\b[^.?!]{0,20}\b(nausea|vomiting|diarrhea|constipation|heartburn|headache|pain|side effects?|symptoms?)\b/,
      /\b(can i eat|should i eat|safe to eat|allowed to eat|how much protein (do i need|should)|what should i eat|how many calories (do i need|should))\b/,
      /\b(side effects?|symptoms?)\b[^.?!]{0,30}\b(should|worried|concern|normal|serious|dangerous|what do i do|what should)\b/,
      /\b(my|the) (dose|injection|shot)\b[^.?!]{0,20}\b(hurt|pain|bleed|swollen|bruise)\b/
    ];
    for (var i = 0; i < medical.length; i++) { if (medical[i].test(t)) return "medical"; }
    return null;
  }

  function screenCoach(t) {
    if (appOperationFrame(t)) return false;
    return /\b(how much weight (will|should|can) i lose|why (am|have) i not losing|not losing weight|weight (loss )?(plateau|stall)|motivat|encourag|meal ideas for (my|a) diet|weight loss tips)\b/.test(t);
  }

  function answer(rawText) {
    var t = normalize(rawText);
    if (!t) {
      return { type: "answer", intent: "empty", email: false,
        text: "Type a question about the app, your subscription, or your account, and the support chat will answer from the Help content, the FAQ, the Terms, and the Privacy Policy." };
    }

    // Distress and safety first.
    if (/\b(kill myself|hurt myself|harm myself|end my life|don't want to live|do not want to live|suicidal|suicide)\b/.test(t)) {
      return { type: "escalation", intent: "distress", email: true, text: TEXT.distress };
    }
    // Anger, accusations, abuse: escalate, never argue.
    if (/\b(scam|fraud|ripoff|rip off|stole my|stealing|you people|fuck|shit|damn you|furious|outrageous|unacceptable)\b/.test(t) ||
        /\bi am (so |very |really )?(angry|furious|upset|frustrated)\b/.test(t)) {
      return { type: "escalation", intent: "angry", email: true, text: TEXT.angry };
    }
    // Legal, press, chargebacks, privacy disputes: escalation only.
    if (/\b(lawyer|attorney|lawsuit|sue|sued|suing|court|legal action|small claims|attorney general)\b/.test(t)) {
      return { type: "escalation", intent: "legal", email: true, text: TEXT.legal };
    }
    if (/\b(chargeback|charge back|dispute (the|this|a|my) charge|disputed the charge|bank dispute)\b/.test(t)) {
      return { type: "escalation", intent: "chargeback", email: true, text: TEXT.chargeback };
    }
    if (/\b(reporter|journalist|press|news (story|article|crew)|media interview|interview you|writing an article about)\b/.test(t)) {
      return { type: "escalation", intent: "press", email: true, text: TEXT.press };
    }
    if (/\b(privacy|data)\b[^.?!]{0,30}\b(violat|breach|complaint|sold|selling|without my permission|stolen)\b/.test(t) ||
        /\b(gdpr|ccpa)\b/.test(t)) {
      return { type: "escalation", intent: "privacyDispute", email: true, text: TEXT.privacyDispute };
    }
    // Refund demand escalates; a neutral refund policy question is
    // answered from the Terms by the knowledge base below.
    if (/\brefund\b[^.?!]{0,40}\b(want|need|demand|give|get|back|now|please|request)\b/.test(t) ||
        /\b(want|need|demand|give me|get) (a |my )?refund\b/.test(t) ||
        /\b(refund me|money back|my money back)\b/.test(t)) {
      return { type: "escalation", intent: "refundDemand", email: true, text: TEXT.refundDemand };
    }
    // Health and medical questions: standing line, no advice, escalate.
    var med = screenMedical(t);
    if (med === "urgent") return { type: "escalation", intent: "urgent", email: true, text: TEXT.urgent };
    if (med === "medical") return { type: "escalation", intent: "medical", email: true, text: TEXT.medical };
    // Coaching topics route to the Companion.
    if (screenCoach(t)) {
      return { type: "answer", intent: "coach", email: false, text: TEXT.coach };
    }
    // Identity and human requests.
    if (/\b(are you|is this) (a |an |really )?(robot|bot|ai|real person|human|person|jessica)\b/.test(t) ||
        /\bwho am i (talking|chatting|speaking) (to|with)\b/.test(t) ||
        /\b(are you real|your name)\b/.test(t)) {
      return { type: "answer", intent: "identity", email: false, text: TEXT.identity };
    }
    if (/\b(talk|speak|chat) (to|with) (a |an )?(human|person|someone|jessica)\b/.test(t) ||
        /\breal (person|human)\b/.test(t) || /\bhuman (help|support|agent)\b/.test(t)) {
      return { type: "passed", intent: "human", email: true, text: TEXT.human };
    }
    // Bug reports pass to Jessica with the triage questions.
    if (/\b(bug|crash|crashes|crashed|broken|does not work|doesn't work|not working|won't load|wont load|freezes|froze|glitch|error message)\b/.test(t) &&
        !/\bcode\b/.test(t)) {
      return { type: "passed", intent: "bug", email: true, text: TEXT.bug };
    }
    // Greetings and thanks.
    if (/^(hi|hello|hey|good morning|good afternoon|good evening)\b/.test(t) && t.length < 40) {
      return { type: "answer", intent: "greeting", email: false,
        text: "Hello. The support chat answers questions about the app, your subscription, and your account. Ask about the price, cancelling, connecting the Companion, backups, or how a feature works." };
    }
    if (/\b(thank you|thanks|thank u)\b/.test(t) && t.length < 60) {
      return { type: "answer", intent: "thanks", email: false,
        text: "You are welcome. Ask anytime. The support chat covers the app, your subscription, and your account." };
    }
    if (/\b(feedback|suggestion|feature request|wish the app)\b/.test(t)) {
      return { type: "passed", intent: "feedback", email: true, text: TEXT.feedback };
    }

    // Knowledge base scoring.
    var best = null, bestScore = 0;
    for (var i = 0; i < KB.length; i++) {
      var score = 0, pats = KB[i].patterns;
      for (var j = 0; j < pats.length; j++) { if (pats[j][0].test(t)) score += pats[j][1]; }
      if (score > bestScore) { bestScore = score; best = KB[i]; }
    }
    if (best && bestScore >= 2) {
      return { type: "answer", intent: best.id, email: false, text: best.text };
    }
    // Outside the sources: pass to Jessica, never guess.
    return { type: "passed", intent: "fallback", email: true, text: TEXT.fallback };
  }

  var SupportAgent = {
    EMAIL: SUPPORT_EMAIL,
    GREETING: GREETING,
    answer: answer,
    _kb: KB,
    _text: TEXT
  };

  if (typeof module !== "undefined" && module.exports) { module.exports = SupportAgent; }
  global.SupportAgent = SupportAgent;

  /* ---------- Chat wiring (browser only) ---------- */

  function wire() {
    var log = document.getElementById("support-chat-log");
    var form = document.getElementById("support-chat-form");
    var input = document.getElementById("support-chat-input");
    if (!log || !form || !input) return;

    function addMessage(who, text) {
      var row = document.createElement("div");
      row.className = "chat-row " + (who === "user" ? "user" : "assistant");
      var msg = document.createElement("div");
      msg.className = "chat-msg " + who;
      // v033: paragraph spacing, text nodes only (never markup).
      String(text).split(/\n\s*\n/).forEach(function (block) {
        if (!block.trim()) return;
        var p = document.createElement("p");
        block.split("\n").forEach(function (line, i, arr) {
          p.appendChild(document.createTextNode(line));
          if (i < arr.length - 1) p.appendChild(document.createElement("br"));
        });
        msg.appendChild(p);
      });
      row.appendChild(msg);
      log.appendChild(row);
      log.scrollTop = log.scrollHeight;
      return row;
    }

    function addEmailButton(userText, replyText) {
      var subject = "New Chapter GLP-1 Tracker support";
      var body = "My support question:\n" + userText + "\n\nSupport chat reply:\n" + replyText;
      var a = document.createElement("a");
      a.className = "btn support-chat-email";
      a.href = "mailto:" + SUPPORT_EMAIL + "?subject=" + encodeURIComponent(subject) +
        "&body=" + encodeURIComponent(body);
      a.textContent = "Email this to Jessica";
      log.appendChild(a);
      log.scrollTop = log.scrollHeight;
    }

    var greeted = false;
    function greet() {
      if (greeted) return;
      greeted = true;
      addMessage("assistant", GREETING);
    }

    function send(text) {
      var clean = String(text || "").trim();
      if (!clean) return;
      greet();
      addMessage("user", clean);
      var reply = SupportAgent.answer(clean);
      addMessage("assistant", reply.text);
      if (reply.email) addEmailButton(clean, reply.text);
    }

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      send(input.value);
      input.value = "";
      input.focus();
    });
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        send(input.value);
        input.value = "";
      }
    });
    var chips = document.querySelectorAll(".support-chat-chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener("click", function () { send(this.textContent); });
    }
    greet();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", wire);
    } else { wire(); }
  }
})(typeof window !== "undefined" ? window : globalThis);
