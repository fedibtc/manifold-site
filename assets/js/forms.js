// Forms that post in the background, as on fedi.xyz (fedibtc/fedi-website,
// assets/js/site.js, which this copies): the submit button says what is
// missing until the required fields are filled. A form with data-altcha posts
// to Leads Hub; that module, loaded at the first focus or input, starts the
// proof of work then and builds the request on submit.
// A textarea with data-urls="N" takes 1 to N http(s) links, one per line,
// as Leads Hub checks them (lib/website-form.ts checkLinks).
const URL_MAX = 500;
const checkLinks = (field) => {
  const lines = field.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const max = Number(field.dataset.urls);
  const bad = lines.find((line) => {
    if (line.length > URL_MAX || /[\s\u0000-\u001f\u007f-\u009f]/.test(line)) return true;
    try {
      const url = new URL(line);
      return (url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".");
    } catch {
      return true;
    }
  });
  field.setCustomValidity(
    lines.length === 0 && field.required && field.value ? "Add at least one link."
      : bad ? `Not a web link: ${bad.slice(0, 60)}`
      : lines.length > max ? `Up to ${max} links, please.`
      : "",
  );
};

// An input with data-contact-for="<select name>" takes a contact of the kind
// that select names, as Leads Hub's PeerBadge parser takes it
// (lib/peerbadge-form.ts): it refuses the request otherwise.
const CONTACT_CHECKS = {
  Email: [(v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter one email address, like ana@example.com."],
  WhatsApp: [(v) => /^\+?[\d\s().-]+$/.test(v) && v.replace(/\D/g, "").length >= 7,
    "Enter the number with its country code, digits only, like +254 712 345 678."],
  Telegram: [(v) => /^[a-z0-9_]+$/.test(v.toLowerCase().replace(/^@/, "")
      .replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//, "").replace(/\/$/, "")),
    "Enter your Telegram username, like @ana_btc."],
  "Fedi username": [(v) => v.replace(/^@/, "") !== "", "Enter your Fedi username, like @ana."],
};
const checkContact = (field) => {
  const method = field.form.elements[field.dataset.contactFor].value;
  const value = field.value.trim();
  const [ok, message] = CONTACT_CHECKS[method] ?? [() => true];
  field.setCustomValidity(value && !ok(value) ? message : "");
};

document.querySelectorAll("form[data-ajax-form]").forEach((form) => {
  const links = [...form.querySelectorAll("textarea[data-urls]")];
  const contacts = [...form.querySelectorAll("input[data-contact-for]")];
  const button = form.querySelector("button[type=submit]");
  const done = form.querySelector(".form-done");
  const error = form.querySelector(".form-error:not(.form-busy)");
  const busy = form.querySelector(".form-busy");
  const update = () => {
    links.forEach(checkLinks);
    contacts.forEach(checkContact);
    const ready = form.checkValidity();
    button.textContent = ready ? button.dataset.labelReady : button.dataset.labelIncomplete;
    button.classList.toggle("is-ready", ready);
  };
  form.addEventListener("input", update);
  form.addEventListener("change", update);
  const altcha = form.dataset.altcha ? () => import(form.dataset.altcha) : null;
  if (altcha) {
    const prepare = () => altcha().then((m) => m.prepare(form), () => {});
    form.addEventListener("focusin", prepare, { once: true });
    form.addEventListener("input", prepare, { once: true });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    error.hidden = true;
    if (busy) busy.hidden = true;
    button.disabled = true;
    button.textContent = button.dataset.labelSending;
    try {
      const request = altcha
        ? await (await altcha()).request(form)
        : { body: new FormData(form) };
      const response = await fetch(form.action, { method: "POST", ...request });
      if (!response.ok) throw new Error(String(response.status));
      form.classList.add("is-done");
      done.hidden = false;
    } catch (e) {
      // 429: Leads Hub's rate limit or its hourly budget; retrying soon won't help.
      (busy && e.message === "429" ? busy : error).hidden = false;
      button.disabled = false;
      update();
    }
  });
  update();
});
