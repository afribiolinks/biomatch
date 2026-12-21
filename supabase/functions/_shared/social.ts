// Keep in sync with automation/config/social.json (npm test checks this).
export const SOCIAL = [
  {
    "id": "whatsapp",
    "name": "WhatsApp channel",
    "url": "https://whatsapp.com/channel/0029Vb7aba7Gk1Fpp7wAyj31"
  },
  {
    "id": "linkedin",
    "name": "LinkedIn",
    "url": "https://www.linkedin.com/company/afribiolink-scientific-limited/"
  },
  {
    "id": "x",
    "name": "X",
    "url": "https://x.com/AfribiolinkS"
  },
  {
    "id": "facebook",
    "name": "Facebook",
    "url": "https://www.facebook.com/profile.php?id=61585210779227"
  },
  {
    "id": "instagram",
    "name": "Instagram",
    "url": "https://www.instagram.com/afribiolink_scientific"
  },
  {
    "id": "youtube",
    "name": "YouTube",
    "url": "https://www.youtube.com/@afribiolinkscientific"
  }
];

export const socialFooterHtml = () =>
  `<p style="font-size:12px;color:#5A6577;margin:8px 0 0">Follow Afribiolink Scientific: ${SOCIAL.map((s) => `<a href="${s.url}" style="color:#0F5C6E">${s.name}</a>`).join(" | ")}</p>`;
export const socialFooterText = () => `Follow Afribiolink Scientific:\n${SOCIAL.map((s) => `${s.name}: ${s.url}`).join("\n")}`;
