// Inside doPost, immediately after the existing secret check:
// if (payload.action === "send_gallery_email") return jsonResponse(sendGalleryEmail_(payload));
function sendGalleryEmail_(p) {
  const fail = {ok:false};
  if (!p || p.action !== "send_gallery_email" || !SECRET_TOKEN || p.secret !== SECRET_TOKEN ||
      !/^[a-f0-9]{64}$/.test(p.review) || typeof p.to !== "string" || p.to.length > 254 ||
      !/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(p.to) ||
      !/^(?:\[Studio test\] )?Your photographs are ready \| Abelle Studios$/.test(p.subject) ||
      typeof p.html !== "string" || typeof p.text !== "string" ||
      p.html.length > 5000 || p.text.length > 2000) return fail;
  const key = PropertiesService.getScriptProperties().getProperty("GALLERY_MAIL_KEY");
  if (!key || key.length < 32 || !Number.isSafeInteger(p.time) || Math.abs(Date.now()-p.time)>120000) return fail;
  const input = JSON.stringify([p.time,p.review,p.to,p.subject,p.html,p.text]);
  const sig = Utilities.base64Encode(Utilities.computeHmacSha256Signature(input,key,Utilities.Charset.UTF_8));
  if (sig !== p.signature) return fail;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return fail;
  try {
    const cache = CacheService.getScriptCache(), id = "gallery-mail-" + p.review;
    if (cache.get(id) === "sent") return {ok:true,galleryReceipt:p.review};
    GmailApp.sendEmail(p.to,p.subject,p.text,{htmlBody:p.html,name:"Abelle Studios"});
    cache.put(id,"sent",300);
    return {ok:true,galleryReceipt:p.review};
  } finally { lock.releaseLock(); }
}
