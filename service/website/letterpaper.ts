// How the website's emails look: like the website. Mail programs know neither style sheets nor
// fonts from the internet, so every style stands where it is used, and tables keep things in place.
import { esc } from "../ordering/mail";
import type { House } from "./house";

const NAVY = "#111D5E";
const QUIET = "#5A6072";
const LINE = "1px solid #E4DED3";
const TITLES = "font-family:Marcellus,Optima,Georgia,serif;font-weight:normal;color:" + NAVY;
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

export const title = (text: string) => `<h1 style="margin:24px 0 0;font-size:34px;line-height:40px;${TITLES}">${text}</h1>`;
export const p = (html: string) => `<p style="margin:10px 0 0">${html}</p>`;
export const alarm = (text: string) => p(`<b style="color:#A5281F">${text}</b>`);
export const link = (url: string, text: string) => `<a href="${esc(url)}" style="color:${NAVY};font-weight:bold">${text}</a>`;
export const button = (url: string, text: string) =>
  `<table ${TABLE} style="margin:26px 0 0"><tr><td bgcolor="${NAVY}" style="border-radius:3px">` +
  `<a href="${esc(url)}" style="display:inline-block;padding:14px 28px;color:#FFFFFF;font-weight:bold;text-decoration:none">${text}</a></td></tr></table>`;

export const code = (text: string) => `<span style="letter-spacing:2px">${text}</span>`;
export const big = (digits: string) => `<p style="margin:4px 0 0;font-size:32px;line-height:40px;font-weight:bold;letter-spacing:4px">${digits}</p>`;
export type Fact = { name: string; value: string; small?: string | null; sum?: boolean };
export const facts = (list: Fact[]) => {
  const cell = (side: "left" | "right", more: string, html: string) => `<td align="${side}" valign="top" style="padding:13px 0;border-bottom:${LINE};${more}">${html}</td>`;
  const row = ({ name, value, small, sum }: Fact) =>
    `<tr>${cell("left", `padding-right:20px;${sum ? "font-size:19px" : "white-space:nowrap"}`, name)}` +
    `${cell("right", `font-weight:bold${sum ? ";font-size:19px" : ""}`, value + (small ? `<br><span style="font-size:14px;font-weight:normal;color:${QUIET}">${small}</span>` : ""))}</tr>`;
  return `<table ${TABLE} width="100%" style="margin:24px 0 0;border-top:${LINE}">${list.map(row).join("")}</table>`;
};

// What stands under a line at the end.
export const foot = (lines: string[]) => `<div style="margin:28px 0 0;padding:10px 0 0;border-top:${LINE};font-size:15px">${lines.map(p).join("")}</div>`;

// Guests see the flag and the name on top. The desk knows where it works.
const masthead = ({ website, name, since }: House) =>
  `<table ${TABLE}><tr><td valign="top"><img src="${esc(website)}/mark.png" alt="" width="50" height="89" style="display:block"></td>` +
  `<td valign="top" style="padding:${since ? 13 : 21}px 0 0 16px;font-size:23px;line-height:26px;${TITLES}">${esc(name)}` +
  `${since ? `<br><span style="font-family:'Helvetica Neue',Arial,sans-serif;font-size:14px;line-height:20px;color:${QUIET}">Since ${since}</span>` : ""}</td></tr></table>`;

// A few lines and nothing else, as somebody would write them.
export const plain = (lines: string[]) =>
  `<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8"></head><body style="font-family:Arial,sans-serif;font-size:16px;line-height:24px">${lines.join("\n")}</body></html>`;

export const page = (body: string, house?: House) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#FFFFFF">
<table ${TABLE} width="100%"><tr><td align="center" style="padding:0 20px 40px">
<table ${TABLE} width="100%" style="max-width:536px"><tr><td align="left" style="font-family:'Helvetica Neue',Arial,sans-serif;font-size:16px;line-height:24px;color:#171C33">
${house ? masthead(house) : ""}
${body}
</td></tr></table></td></tr></table></body></html>`;
