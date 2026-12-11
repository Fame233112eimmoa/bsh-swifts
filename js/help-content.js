/**
 * Instant answers for the help widget.
 * Each topic has a short question (shown as a suggestion), an answer, and
 * keywords used to match what a visitor types. Keep the wording in step with
 * the FAQ section on the homepage.
 */
export const HELP_TOPICS = [
  {
    id: "find-number",
    question: "Where do I find my tracking number?",
    answer:
      "It is on your shipping receipt and on the label. BSH Swifts tracking numbers start with BSH, followed by 10 digits and 2 letters, for example BSH4829301756QZ.",
    keywords: ["find", "where", "number", "receipt", "label", "lost number", "tracking number"],
  },
  {
    id: "updates",
    question: "How often is tracking updated?",
    answer:
      "Each time your package is scanned at a new stage. The tracking page updates live, so there is no need to refresh it.",
    keywords: ["how often", "update", "updated", "refresh", "live", "scan"],
  },
  {
    id: "no-change",
    question: "Why has my tracking not changed?",
    answer:
      "Long legs, such as international flights or sea crossings, can pass without new scans. If nothing has changed for several business days, talk to our team and include your tracking number.",
    keywords: ["not changed", "no change", "stuck", "not moving", "same status", "delay", "delayed", "late", "slow"],
  },
  {
    id: "on-hold",
    question: "What does \"On Hold\" mean?",
    answer:
      "Something needs attention before the shipment can continue, often paperwork or an address detail. Our team is working on it. Talk to us if you can help resolve it faster.",
    keywords: ["on hold", "hold", "held", "attempted", "delivery attempted", "missed"],
  },
  {
    id: "duties",
    question: "Who pays import duties and taxes?",
    answer:
      "They are set by the destination country. Unless the sender has arranged to pay them, they are usually collected from the receiver before delivery.",
    keywords: ["duty", "duties", "tax", "taxes", "customs", "import", "fee", "fees", "charge", "charges", "vat", "pay", "pays"],
  },
  {
    id: "address",
    question: "Can I change the delivery address?",
    answer:
      "Talk to our team with your tracking number as soon as possible. Changes may not be possible once a shipment is out for delivery.",
    keywords: ["change address", "address", "redirect", "wrong address", "reroute", "deliver to"],
  },
  {
    id: "account",
    question: "Do I need an account to track?",
    answer:
      "No. Anyone with a tracking number can track it. With a free account, every shipment you track is saved to My Shipments, and you can chat with our team.",
    keywords: ["account", "sign up", "signup", "register", "log in", "login", "my shipments"],
  },
  {
    id: "multiple",
    question: "Can I track several shipments at once?",
    answer:
      "Yes. Enter up to 10 tracking numbers in the box at the top of the homepage, separated by commas or new lines.",
    keywords: ["several", "multiple", "many", "more than one", "at once", "bulk"],
  },
];

/* Topics shown as suggestions when the help panel opens. */
export const SUGGESTED_TOPIC_IDS = ["find-number", "no-change", "on-hold", "duties"];

/* Words that mean "I want a person". */
export const HUMAN_KEYWORDS = [
  "human",
  "person",
  "agent",
  "someone",
  "staff",
  "team",
  "talk",
  "speak",
  "chat",
  "contact",
  "support",
  "help me",
  "complaint",
  "call",
  "phone",
  "email",
];

/* Words that mean "tell me about your services". */
export const SERVICE_KEYWORDS = ["service", "services", "express", "standard", "economy", "freight", "ship", "send", "price", "cost", "rate", "quote"];
