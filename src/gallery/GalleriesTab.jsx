import { useEffect, useState } from "react";
import { Plus, Copy, FolderOpen, ExternalLink, RotateCcw, LockKeyhole, Image as ImageIcon, X } from "lucide-react";
import { adminFetch } from "../admin/adminApi";
import "./gallery.css";

async function call(action, slug, body) {
  const response = await adminFetch("/api/gallery?" + new URLSearchParams({ action, ...(slug ? { slug } : {}) }), body !== undefined ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Gallery operation failed.");
  return data;
}
const galleryURL = slug => location.origin + "/gallery/" + slug;
const statusOf = gallery => gallery.expires_at && Date.parse(gallery.expires_at) <= Date.now() ? "Expired" : gallery.published ? "Published" : "Draft";
function CoverTile({ slug, photo, selected, choose }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let url;
    async function load() {
      const response = await adminFetch("/api/gallery?" + new URLSearchParams({ action: "admin-thumbnail", slug }), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: photo.id }), signal: controller.signal
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob);
        setSrc(url);
      }
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [slug, photo.id]);
  return <button type="button" className="ag-tile" aria-pressed={selected} disabled={!src || failed} onClick={choose}>
    {failed ? "Unavailable" : src ? <img src={src} alt="" onError={() => setFailed(true)}/> : "Loading…"}
    <span>{selected ? "✓ " : ""}{photo.name}</span>
  </button>;
}

function CoverPicker({ gallery, close, saved }) {
  const [photos, setPhotos] = useState([]), [page, setPage] = useState(null);
  const [start, setStart] = useState(0), [selected, select] = useState(gallery.cover_file_id ?? null);
  const [pending, setPending] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const slug = gallery.slug;
  useEffect(() => {
    let current = true;
    call("admin-photos", slug, { page }).then(data => {
      if (current) {
        setPhotos(old => [...old, ...data.photos.filter(p => p.hasPreview)]);
        setNext(data.nextPage);
      }
    }).catch(e => { if (current) setError(e.message); })
      .finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [slug, page]);
  const [next, setNext] = useState(null);
  async function save() {
    setSaving(true); setError("");
    try { saved((await call("admin-cover", slug, { file: selected })).gallery); }
    catch (e) { setError(e.message); setSaving(false); }
  }
  return <dialog className="ag-dialog ag-picker" aria-label="Gallery cover" ref={openDialog}
    onCancel={e => { e.preventDefault(); if (!saving) close(); }}>
    <div className="ag-admin-heading"><h2>Gallery cover</h2><button className="ag-icon" disabled={saving} onClick={close} aria-label="Close"><X/></button></div>
    <p>{gallery.title} · Clients see this photo after entering their code.</p>
    <button className="ag-quiet" disabled={saving} aria-pressed={selected === null} onClick={() => select(null)}>{selected === null ? "✓ " : ""}Automatic · First available photo</button>
    <div className="ag-cover-grid">{photos.slice(start, start + 8).map(photo =>
      <CoverTile key={photo.id} slug={slug} photo={photo} selected={selected === photo.id} choose={() => select(photo.id)}/>
    )}</div>
    {pending ? <p>Loading photos…</p> : !photos.length && !error && <p>No previews available yet. Check the gallery folder in Drive.</p>}
    <div className="ag-actions">
      {start > 0 && <button className="ag-quiet" onClick={() => setStart(start - 8)}>Previous</button>}
      {start + 8 < photos.length ? <button className="ag-quiet" onClick={() => setStart(start + 8)}>Next</button> :
        next && <button className="ag-quiet" disabled={pending} onClick={() => { setPending(true); setPage(next); }}>Load more</button>}
    </div>
    {error && <p role="alert" className="ag-error">{error}</p>}
    <button className="ag-primary" disabled={saving || selected === (gallery.cover_file_id ?? null)} onClick={save}>{saving ? "Saving…" : "Save cover"}</button>
  </dialog>;
}
function openDialog(node) {
  if (node && !node.open) node.showModal();
}

function GalleryEmail({ gallery, code, close }) {
  const [to, setTo] = useState(gallery.booking?.email || ""), [access, setAccess] = useState(code || "");
  const [review, setReview] = useState(null), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (busy || sent) return;
    setBusy(true); setError("");
    try {
      const body = { to: to.trim(), code: access.trim() };
      if (!review) setReview(await call("admin-email-review", gallery.slug, body));
      else {
        const result = await call("admin-email-send", gallery.slug, { ...body, approval: review.review });
        if (result.sent) setSent(true);
      }
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <dialog ref={openDialog} className="ag-dialog ag-picker" aria-label="Email gallery"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="ag-admin-heading"><h2>{sent ? "Email sent" : review ? "Review email" : "Email gallery"}</h2>
      <button type="button" className="ag-icon" disabled={busy} onClick={close} aria-label="Close"><X/></button></div>
    {sent ? <p role="status">Gmail accepted the email to {review.to}.</p> :
      <form onSubmit={submit} style={{display:"grid",gap:14,minWidth:0,overflowWrap:"anywhere"}}>
        {!review ? <>
          <strong>{gallery.title}</strong>
          <label>Recipient email<input required type="email" autoComplete="off" maxLength={254} value={to} onChange={e => setTo(e.target.value)}/></label>
          {!code && <label>Current access code<input required autoComplete="off" maxLength={24} value={access} onChange={e => setAccess(e.target.value)}/></label>}
          <p>This email includes both the gallery link and access code. Check the address carefully.</p>
          <button className="ag-primary" disabled={busy}>{busy ? "Preparing…" : "Review email"}</button>
        </> : <>
          {review.preview && <p><strong>Studio test only.</strong> This preview link may require a Vercel login. Use your own address.</p>}
          <div>To <strong>{review.to}</strong><br/>{review.subject}</div>
          <small>{review.link}</small>
          <iframe title="Email preview" sandbox="" referrerPolicy="no-referrer" srcDoc={review.html} style={{width:"100%",border:0,height:"45vh"}}/>
          {!review.connected && <p>Sending is unavailable until Apps Script is connected. You can copy the draft below.</p>}
          <div className="ag-actions">
            <button type="button" className="ag-quiet" disabled={busy} onClick={() => { setReview(null); setError(""); setCopied(false); }}>Edit</button>
            <button type="button" className="ag-quiet" onClick={async () => {
              try { await navigator.clipboard.writeText(review.subject + "\n\n" + review.text); setCopied(true); }
              catch { setError("Could not copy the draft."); }
            }}>{copied ? "Copied" : "Copy draft"}</button>
            <button className="ag-primary" type="submit" disabled={busy || !review.connected}>{busy ? "Sending…" : "Approve & send"}</button>
          </div>
        </>}
        {error && <p role="alert" className="ag-error">{error}</p>}
      </form>}
  </dialog>;
}

export default function GalleriesTab({ booking = null }) {
  const [focus, setFocus] = useState(booking);
  async function linkBooking() {
    setBusy(true); setError(""); setNotice("");
    try {
      await call("admin-link-booking",null,{booking:focus.id,folder:focus.folder});
      await refresh();
      setNotice("Gallery linked. No email was sent.");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const [email, setEmail] = useState(null);
  function emailButton(gallery, code) {
    return <button type="button" className="ag-quiet" disabled={busy} onClick={() => setEmail({ gallery, code })}>Email gallery</button>;
  }
  const [picker, setPicker] = useState(null);
  function coverButton(g) {
    return <button type="button" className="ag-quiet" disabled={busy} onClick={() => setPicker(g)}><ImageIcon size={15}/>{g.cover_file_id ? "Change cover" : "Choose cover"}</button>;
  }
  const [galleries, setGalleries] = useState([]), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [create, setCreate] = useState(false), [generated, setGenerated] = useState(null), [search, setSearch] = useState("");
  const [form, setForm] = useState({ title: "", folder: "", shootDate: "", expiry: "" });
  const [trash, setTrash] = useState(false), [selected, setSelected] = useState([]);
  const [pending, setPending] = useState(null);
  async function refresh() {
    setLoading(true); setSelected([]);
    try { const result = await call("admin-list"); setGalleries(result.galleries); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setError("Clipboard unavailable. Select and copy the link or code instead."); }
  }
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const result = await call("admin-create", null, form);
      setGalleries(old => [result.gallery, ...old]); setGenerated(result);
      setFocus(null); setSearch(""); setCreate(false); setForm({ title: "", folder: "", shootDate: "", expiry: "" });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function update(g, action) {
    if (action === "admin-rotate" && !window.confirm("Generate a new access code? The previous code and active client sessions will stop working.")) return;
    if (action === "admin-unpublish" && !window.confirm("Unpublish this gallery? Clients will lose access immediately.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await call(action, g.slug, {});
      setGalleries(old => old.map(item => item.slug === g.slug ? result.gallery : item));
      if (result.code) setGenerated(result); else setNotice(action === "admin-publish" ? "Gallery published." : "Gallery unpublished.");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function publishGenerated() {
    if (!generated || generated.gallery.published) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await call("admin-publish", generated.gallery.slug, {});
      setGalleries(old => old.map(g => g.slug === result.gallery.slug ? result.gallery : g));
      setGenerated(old => old ? { ...old, gallery: result.gallery } : old);
      setNotice("Gallery published. You can now share the private access details.");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const active = galleries.filter(g => !g.deleted_at);
  const deleted = galleries.filter(g => g.deleted_at).sort((a,b) => Date.parse(b.deleted_at) - Date.parse(a.deleted_at));
  const linked = focus && galleries.find(g => g.booking_id === focus.id);
  const trashView = focus ? Boolean(linked?.deleted_at) : trash;
  const visible = focus ? (linked ? [linked] : []) : (trash ? deleted : active).filter(g =>
    [g.title, g.booking?.booking_reference].some(v => v?.toLowerCase().includes(search.toLowerCase())));
  const chosen = visible.filter(g => selected.includes(g.slug));
  const expired = active.filter(g => statusOf(g) === "Expired").length;
  const deadline = g => Date.parse(g.deleted_at) + 30 * 86400000;
  const canRestore = g => deadline(g) > Date.now();
  const deadlineLabel = g => new Date(deadline(g)).toLocaleString("en-PH", { timeZone:"Asia/Manila", dateStyle:"medium", timeStyle:"short" });
  function switchTab(value) {
    setFocus(null); setTrash(value); setSearch(""); setSelected([]); setNotice(""); setError("");
  }
  function confirmChange(operation, rows, label) {
    setNotice(""); setError("");
    setPending({operation, rows, label});
  }
  async function applyChange() {
    if (busy || !pending) return;
    const {operation, rows} = pending;
    setBusy(true);
    try {
      const items = rows.map(({slug, deleted_at}) => ({slug, deleted_at}));
      const {count} = await call("admin-" + operation, null, {confirm:operation, items});
      const action = {trash:"moved to Trash",restore:"restored as unpublished drafts",purge:"permanently deleted"}[operation];
      setNotice(count + (count === 1 ? " gallery " : " galleries ") + (count === 1 ? action.replace("drafts","a draft") : action) + ".");
      setSelected([]); setPending(null); setSearch("");
      if (focus && operation !== "restore") { setFocus(null); setTrash(false); }
      const changed = new Set(rows.map(g => g.slug));
      setGalleries(old => old.filter(g => !changed.has(g.slug)));
      await refresh();
    } catch (e) { setPending(null); setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="ag-admin">
    <div className="ag-stat-grid">{[["Galleries", active.length], ["Published", active.filter(g => statusOf(g) === "Published").length], ["Drafts", active.filter(g => statusOf(g) === "Draft").length], ["Expired", expired]].map(([label, value]) => <div className="ag-stat" key={label}><span>{label}</span><strong>{loading ? "—" : value}</strong></div>)}</div>
    <div className="ag-admin-panel">
      <div className="ag-admin-heading"><div><h2>Client collections</h2><p>Private delivery from your studio's Google Drive folders.</p></div>{!trashView && <button type="button" className="ag-primary" onClick={() => { setCreate(true); setError(""); }} disabled={loading || busy}><Plus size={18}/> New gallery</button>}</div>
      <div className="ag-actions ag-trash-tabs" aria-label="Gallery views">
        <button className={trashView ? "ag-quiet" : "ag-primary"} aria-pressed={!trashView} disabled={busy} onClick={() => switchTab(false)}>Galleries ({active.length})</button>
        <button className={trashView ? "ag-primary" : "ag-quiet"} aria-pressed={trashView} disabled={busy} onClick={() => switchTab(true)}>Trash ({deleted.length})</button>
        {!focus && trash && !search && deleted.length > 0 && <button className="ag-quiet ag-danger" disabled={busy || loading} onClick={() => confirmChange("purge",deleted,"Empty Trash")}>Empty Trash</button>}
      </div>
      {focus && <div className="ag-actions ag-booking-focus"><strong>Booking · {focus.name}</strong>
        <button className="ag-quiet" disabled={busy} onClick={() => switchTab(false)}>Show all galleries</button>
      </div>}
      {trashView && <p className="ag-trash-note">Restore galleries within 30 days. After that, hourly cleanup removes their records. Original photos stay in Google Drive.</p>}
      <div className="ag-admin-search">{!focus && <input type="search" placeholder="Search galleries or booking references…" aria-label="Search galleries" value={search} onChange={e => { setSearch(e.target.value); setSelected([]); }}/> }<button className="ag-quiet" onClick={() => { setError(""); refresh(); }} disabled={loading || busy}><RotateCcw size={15}/> Refresh</button></div>
      {error && !create && <div role="alert" className="ag-error ag-status">{error}</div>}{notice && <div role="status" className="ag-status">{notice}</div>}
      {!focus && !loading && visible.length > 0 && <div className="ag-actions ag-bulk">
        <label><input type="checkbox" disabled={busy} checked={chosen.length === visible.length} onChange={e => setSelected(e.target.checked ? visible.map(g => g.slug) : [])}/> Select all shown</label>
        {chosen.length > 0 && <>
          {trash && <button className="ag-quiet" disabled={busy || !chosen.every(canRestore)} onClick={() => confirmChange("restore",chosen,"Restore selected")}>Restore selected ({chosen.length})</button>}
          <button className="ag-quiet ag-danger" disabled={busy} onClick={() => confirmChange(trash ? "purge" : "trash",chosen,trash ? "Delete permanently" : "Move to Trash")}>
            {trash ? "Delete permanently" : "Move to Trash"} ({chosen.length})
          </button>
        </>}
      </div>}
      {loading ? <p className="ag-empty">Loading galleries…</p> : focus && !linked ? <div className="ag-empty">
        <h3>No linked gallery yet</h3>
        <p>Verify this booking’s saved folder in Abelle Client Photos and link it as a private draft. No new Drive folder or email will be created.</p>
        <button className="ag-primary" disabled={busy} onClick={linkBooking}>{busy ? "Checking folder…" : "Link booking folder"}</button>
      </div> : !visible.length ? <div className="ag-empty"><ImageIcon size={32}/><h3>{search ? "No matching galleries" : trash ? "Trash is empty" : "No galleries yet"}</h3><p>{search ? "Try another search." : trash ? "Deleted galleries will appear here." : "Create a gallery from a dedicated client folder in Google Drive."}</p></div> : <div className="ag-admin-list">{visible.map(g => <article className="ag-admin-row" key={g.slug}>
        {!focus && <input type="checkbox" aria-label={"Select " + g.title} disabled={busy} checked={selected.includes(g.slug)}
          onChange={e => setSelected(e.target.checked ? [...selected,g.slug] : selected.filter(id => id !== g.slug))}/>}
        <div className="ag-folder-icon"><FolderOpen size={24}/></div><div className="ag-row-name"><strong>{g.title}</strong><span>{g.shoot_date || "No shoot date"} · {g.expires_at ? "Expires " + new Date(g.expires_at).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" }) : "No expiry"}</span>
        {g.booking_id && <span>{g.booking?.booking_reference || "Linked booking"}{g.needs_code && !g.deleted_at ? " · Code generated on first publish" : ""}</span>}
        {trashView && <span>{canRestore(g) ? "Restore before " + deadlineLabel(g) + " PHT" : "Awaiting permanent deletion"}</span>}
        </div>{!trashView && <span className={"ag-pill " + (statusOf(g) === "Published" ? "ag-published" : "")}>{!g.published && statusOf(g) === "Expired" ? "Draft · Expired" : statusOf(g)}</span>}
        <div className="ag-actions">
        {trashView ? <>
          <button className="ag-quiet" disabled={busy || !canRestore(g)} onClick={() => confirmChange("restore",[g],"Restore")}>Restore</button>
          <button className="ag-quiet ag-danger" disabled={busy} onClick={() => confirmChange("purge",[g],"Delete permanently")}>Delete permanently</button>
        </> : <>
        {g.booking_id && <a className="ag-quiet" target="_blank" rel="noreferrer" href={"https://drive.google.com/drive/folders/" + g.drive_folder_id}><FolderOpen size={15}/> Open folder</a>}
        {coverButton(g)}
        {statusOf(g) === "Published" && emailButton(g)}
        {statusOf(g) === "Published" ? <><button className="ag-quiet" onClick={() => copy(galleryURL(g.slug))}><Copy size={15}/> Link</button><a className="ag-quiet" href={galleryURL(g.slug)} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open</a><button className="ag-quiet" disabled={busy} onClick={() => update(g,"admin-unpublish")}>Unpublish</button></> : <button className="ag-primary" disabled={busy || statusOf(g) === "Expired"} onClick={() => update(g, "admin-publish")}>Publish</button>}
        <button className="ag-quiet" disabled={busy} onClick={() => update(g, "admin-rotate")}><LockKeyhole size={15}/> New code</button>
        <button className="ag-quiet ag-danger" disabled={busy} onClick={() => confirmChange("trash",[g],"Move to Trash")}>Move to Trash</button>
        </>}
      </div></article>)}</div>}
    </div>
    {pending && <dialog className="ag-dialog ag-picker ag-confirm" ref={openDialog} aria-label={pending.label}
      onCancel={e => { e.preventDefault(); if (!busy) setPending(null); }}>
      <h2>{pending.label}?</h2>
      <p>{pending.operation === "purge" ? "This permanently deletes the listed gallery records. You cannot undo it." :
          pending.operation === "restore" ? "These galleries will return as unpublished drafts. Existing expiry dates are kept. Clients cannot open them until you publish again." :
          "Clients will lose access immediately. You have 30 days to restore these galleries."}</p>
      <strong>{pending.rows.length} {pending.rows.length === 1 ? "gallery" : "galleries"}</strong>
      <ul>{pending.rows.map(g => <li key={g.slug}>{g.title}{g.shoot_date && " · " + g.shoot_date}</li>)}</ul>
      <p>Original photos in Google Drive will stay untouched.</p>
      <div className="ag-actions">
        <button className="ag-quiet" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
        <button className={"ag-primary" + (pending.operation === "restore" ? "" : " ag-destructive")} disabled={busy} onClick={applyChange}>{busy ? "Updating…" : pending.label}</button>
      </div>
    </dialog>}
    {email && <GalleryEmail {...email} close={() => setEmail(null)}/>}
    {picker && <CoverPicker gallery={picker} close={() => setPicker(null)} saved={gallery => {
      setGalleries(old => old.map(g => g.slug === gallery.slug ? gallery : g));
      setGenerated(old => old?.gallery.slug === gallery.slug ? { ...old, gallery } : old);
      setNotice("Gallery cover saved."); setPicker(null);
    }}/>}
    {create && <div className="ag-modal"><form className="ag-dialog" onSubmit={submit}><div className="ag-admin-heading"><h2>New private gallery</h2><button type="button" className="ag-icon" aria-label="Close" onClick={() => { setCreate(false); setError(""); }}><X/></button></div>
      <label>Gallery title<input required maxLength={120} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. The Santos Family"/></label>
      <label>Google Drive folder URL or ID<input required value={form.folder} onChange={e => setForm({ ...form, folder: e.target.value })} placeholder="Paste a private client folder link"/></label><p>Choose a direct subfolder of the dedicated studio gallery folder. No public sharing is needed.</p>
      <div className="ag-date-grid"><label>Shoot date<input type="date" value={form.shootDate} onChange={e => setForm({ ...form, shootDate: e.target.value })}/></label><label>Expires (optional)<input type="date" value={form.expiry} onChange={e => setForm({ ...form, expiry: e.target.value })}/></label></div>
      {error && <p role="alert" className="ag-error">{error}</p>}<button className="ag-primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create draft"}</button>
    </form></div>}
    {generated && <div className="ag-modal"><section className="ag-dialog"><div className="ag-admin-heading"><h2>Private access details</h2><button className="ag-icon" aria-label="Close" onClick={() => { setGenerated(null); setError(""); setNotice(""); }} disabled={busy}><X/></button></div><p>Copy the code now. It cannot be retrieved after closing; you can generate a replacement later.</p><label>Gallery link<input readOnly value={galleryURL(generated.gallery.slug)}/></label><label>Access code<input readOnly value={generated.code}/></label>{coverButton(generated.gallery)}{!generated.gallery.published && <button className="ag-primary" disabled={busy} onClick={publishGenerated}>{busy ? "Publishing…" : "Publish gallery"}</button>}
      <button className={generated.gallery.published ? "ag-primary" : "ag-quiet"} disabled={busy} onClick={() => copy(galleryURL(generated.gallery.slug) + "\nAccess code: " + generated.code)}><Copy size={17}/> Copy access details</button>
      {generated.gallery.published && emailButton(generated.gallery, generated.code)}
      {generated.gallery.published && <a className="ag-quiet" target="_blank" rel="noreferrer" href={galleryURL(generated.gallery.slug)}><ExternalLink size={15}/> Preview client gallery</a>}{notice && <p role="status">{notice}</p>}{error && <p role="alert" className="ag-error">{error}</p>}<p>{generated.gallery.published ? "The new access code is now active." : "Save the code and publish when the photographs are ready."}</p></section></div>}
  </div>;
}
