// Words and layout of the school's account emails. Edit the words here.
const SITE = 'https://fahmidschool.com.ng';
const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

const EMAILS = {
  reset: {
    subject: 'Set a new password for your school account', image: 'reset-password.png', alt: 'Set a new password',
    title: 'Set a new password', button: 'Choose a new password',
    intro: () => 'We got a request to set a new password for your school account.',
    rows: d => [['Account', d.email], ['The button works', 'Once, for a short time']],
    note: 'The button works for a short time and only once. If you did not ask for this, ignore this email. Your password will stay the same.'
  },
  verify: {
    subject: 'Please confirm your email address', image: 'verify-email.png', alt: 'Confirm your email',
    title: 'Confirm your email', button: 'Confirm my email',
    intro: () => 'Please confirm that this email address belongs to you.',
    rows: d => [['Email address', d.email], ['What to do', 'Press the button once']],
    note: 'If you do not have an account with us, ignore this email.'
  },
  changed: {
    subject: 'Your sign-in email was changed', image: 'email-changed.png', alt: 'Your email was changed',
    title: 'Your sign-in email changed', button: 'Contact the school',
    intro: () => 'The email you use to sign in to your school account was changed. If you asked for this, you do not need to do anything.',
    rows: d => [['Old email', d.email], ['New email', d.newEmail]],
    note: 'If you did not ask for this change, contact the school office today.'
  }
};

export function buildEmail(type, data) {
  const e = EMAILS[type];
  const link = data.link || SITE + '/contact.html';
  const hello = data.name ? `Hello ${data.name},` : 'Hello,';
  const lines = [e.intro(data)];
  const sans = "font-family:Helvetica,Arial,sans-serif;";
  const serif = "font-family:Georgia,'Times New Roman',serif;";
  const ink = '#172036', soft = '#555B68', line = '#D9DADF';
  const p = t => `<p style="${sans}margin:0 0 14px;font-size:16px;line-height:26px;color:${ink};">${esc(t)}</p>`;
  const row = ([k, v]) => `<tr><td style="${sans}padding:12px 12px 12px 0;border-bottom:1px solid ${line};font-size:14px;line-height:20px;color:${soft};vertical-align:top;">${esc(k)}</td><td align="right" style="${sans}padding:12px 0;border-bottom:1px solid ${line};font-size:14px;line-height:20px;color:${ink};word-break:break-all;">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(e.subject)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(lines[0])}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"><tr><td align="center" style="padding:16px 10px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;border:1px solid ${line};">
<tr><td><img src="${SITE}/images/${e.image}" width="600" alt="Fahmid Nursery and Primary School" style="display:block;width:100%;height:auto;border:0;${serif}color:${ink};"></td></tr>
<tr><td style="padding:8px 28px 32px;">
<h1 style="${serif}font-weight:normal;text-align:center;margin:0 0 28px;font-size:27px;line-height:34px;color:${ink};">${esc(e.title)}</h1>
${p(hello)}${p(e.intro(data))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 26px;border-top:1px solid ${ink};">${e.rows(data).map(row).join('')}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${ink}" style="border-radius:3px;">
<a href="${esc(link)}" style="${sans}display:block;padding:17px 20px;font-size:16px;line-height:20px;font-weight:bold;letter-spacing:0.3px;color:#ffffff;text-decoration:none;">${esc(e.button)}</a></td></tr></table>
<p style="${sans}margin:22px 0 0;font-size:14px;line-height:22px;color:${soft};">${esc(e.note)}</p>
${data.link ? `<p style="${sans}margin:22px 0 0;padding-top:18px;border-top:1px solid ${line};font-size:12px;line-height:19px;color:${soft};">If the button does not open, copy this address into your browser:<br><a href="${esc(link)}" style="color:${ink};word-break:break-all;">${esc(link)}</a></p>` : ''}
</td></tr></table>
<p style="${sans}margin:18px 0 0;font-size:12px;line-height:19px;color:${soft};">Fahmid Nursery and Primary School<br><a href="${SITE}" style="color:${soft};">fahmidschool.com.ng</a><br>Please do not reply to this email.</p>
</td></tr></table></body></html>`;
  const lines2 = e.rows(data).map(r => r.join(': ')).join('\n');
  const text = [hello, ...lines, lines2, `${e.button}: ${link}`, e.note, 'Fahmid Nursery and Primary School'].join('\n\n');
  return { subject: e.subject, html, text };
}
