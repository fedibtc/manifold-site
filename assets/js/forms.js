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

document.querySelectorAll("form[data-ajax-form]").forEach((form) => {
  const links = [...form.querySelectorAll("textarea[data-urls]")];
  const button = form.querySelector("button[type=submit]");
  const done = form.querySelector(".form-done");
  const error = form.querySelector(".form-error:not(.form-busy)");
  const busy = form.querySelector(".form-busy");
  const update = () => {
    links.forEach(checkLinks);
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
