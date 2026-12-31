// Hands the texts of service/messages/texts.ts in for Meta's approval. Only approved ones can start a chat.
//
//   node scripts/whatsapp-texts.js                  shows them, and sends nothing
//   node scripts/whatsapp-texts.js state <account>  what Meta says about each of them
//   node scripts/whatsapp-texts.js send <account>   hands in the new and the changed ones
//
// <account> is the number of the WhatsApp Business account. Run it in the live container, once the
// number is connected (the setting WHATSAPP) and the house has its name and number in the settings:
//   sudo docker exec platformAnchorageBackend node scripts/whatsapp-texts.js
const { messageSettings } = require("../dist/service/messages/settings");
const { templates } = require("../dist/service/messages/texts");
const { askAbout } = require("../dist/service/messages/whatsapp");

const HOUR = 60 * 60 * 1000;
// Nobody real. Meta wants an example for every word that is filled in.
const example = {
  booking_id: "example",
  name: "Ravi Kumar",
  email: "ravi@example.com",
  phone: "",
  room: "104",
  arrives: new Date(Date.now() + 3 * HOUR),
  checkout: new Date(Date.now() + 99 * HOUR),
  trip: { at: new Date(Date.now() + 2 * HOUR).toISOString(), place: "airport t3", driver: "suresh", driver_phone: "98000 00002", car: "Innova", number: "DL 1AB 1234" },
  sent: {},
};
const bodyOf = ({ components }) => components.find(({ type }) => type === "BODY").text;
const buttonOf = ({ components }) => components.find(({ type }) => type === "BUTTONS")?.buttons[0].text;

async function atMeta(account) {
  const { status, said } = await askAbout(`${account}/message_templates?fields=id,name,status,category,rejected_reason,components&limit=200`, "GET");
  if (status !== 200) throw new Error(`Meta answers ${status}: ${said?.error?.message}`);
  return new Map(said.data.map((text) => [text.name, text]));
}

async function run([what, account]) {
  const texts = templates(example, await messageSettings());
  if (!what) return texts.forEach((text) => console.log(`---- ${text.name}\n${bodyOf(text)}\n${buttonOf(text) ? `[${buttonOf(text)}]\n` : ""}`));
  if (!["state", "send"].includes(what) || !/^\d+$/.test(account ?? "")) throw new Error("Use it like this: state <account>, or send <account>");

  const there = await atMeta(account);
  for (const text of texts) {
    const known = there.get(text.name);
    const same = known && bodyOf(known) === bodyOf(text) && buttonOf(known) === buttonOf(text);
    if (what === "state" || same) {
      const state = known ? [known.status, known.category, known.rejected_reason !== "NONE" && known.rejected_reason, !same && "another text than ours"] : ["not handed in"];
      console.log(`${text.name}: ${state.filter(Boolean).join(", ")}`);
      continue;
    }
    const { status, said } = await askAbout(known ? known.id : `${account}/message_templates`, "POST", known ? { category: text.category, components: text.components } : text);
    console.log(`${text.name}: ${status === 200 ? `handed in, ${said.status ?? "changed"}` : `refused, ${said?.error?.error_user_msg ?? said?.error?.message}`}`);
  }
}

run(process.argv.slice(2))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
