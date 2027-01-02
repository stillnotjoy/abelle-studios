import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowDownToLine, ArrowLeft, ArrowRight, Heart, Image as ImageIcon, LockKeyhole, X } from "lucide-react";
import "./gallery.css";
const api = (slug, action, extra = {}) => "/api/gallery?" + new URLSearchParams({ slug, action, ...extra });
const dateLabel = value => value ? new Intl.DateTimeFormat("en-PH", { dateStyle: "long", timeZone: "Asia/Manila" }).format(new Date(value + "T12:00:00+08:00")) : "";

function Photo({ slug, photo, className = "", fallback, ...props }) {
  const [failed, setFailed] = useState(false);
  if (failed && fallback) return <Photo slug={slug} photo={fallback} className={className} {...props}/>;
  if (!photo.hasPreview || failed) return <div className={"ag-photo-empty " + className} {...props}><ImageIcon size={28}/><span>Preview unavailable</span></div>;
  return <img className={className} src={api(slug, "preview", { file: photo.id })} alt={photo.name} loading="lazy" onError={() => setFailed(true)} {...props}/>;
}

export default function Gallery() {
  const { slug } = useParams();
  return <GalleryContent key={slug} slug={slug} />;
}

function GalleryContent({ slug }) {
  const [gallery, setGallery] = useState(null), [phase, setPhase] = useState("loading");
  const [code, setCode] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [favourites, setFavourites] = useState([]), [onlyFavourites, setOnlyFavourites] = useState(false), [active, setActive] = useState(null);
  async function loadGallery(page) {
    const response = await fetch(api(slug, "list", page ? { page } : {}), { credentials: "same-origin", cache: "no-store" });
    const data = await response.json();
    if (response.status === 401) { setGallery(null); setPhase("locked"); return; }
    if (!response.ok) { setGallery(null); setPhase("unavailable"); setError(data.error || "Gallery unavailable."); return; }
    setGallery(old => page && old ? { ...data, photos: [...old.photos, ...data.photos] } : data);
    setPhase("open");
  }
  useEffect(() => {
    setPhase("loading"); setGallery(null); setCode(""); setError(""); setFavourites([]); setOnlyFavourites(false); setActive(null);
    const previous = document.title;
    document.title = "Private Gallery | Abelle Studios";
    loadGallery().catch(() => { setPhase("unavailable"); setError("Unable to reach the gallery. Please try again."); });
    return () => { document.title = previous; };
    // Reset everything when the private gallery route changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  useEffect(() => {
    if (!active) return;
    const escape = event => { if (event.key === "Escape") setActive(null); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active]);
  async function unlock(e) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await fetch(api(slug, "unlock"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }), credentials: "same-origin" });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || "Could not unlock gallery.");
      setCode(""); await loadGallery();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function lock() {
    setBusy(true);
    try {
      const response = await fetch(api(slug, "logout"), { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw Error("Unable to lock gallery.");
      setGallery(null); setActive(null); setFavourites([]); setOnlyFavourites(false); setPhase("locked"); setError("");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const toggle = id => setFavourites(old => old.includes(id) ? old.filter(value => value !== id) : [...old, id]);
  const photos = gallery?.photos || [], visible = onlyFavourites ? photos.filter(p => favourites.includes(p.id)) : photos;
  const first = photos.find(photo => photo.hasPreview);
  const cover = gallery?.coverId ? { id: gallery.coverId, name: gallery.title, hasPreview: true } : first;
  const activePhoto = photos.find(p => p.id === active);
  return <main className="ag-public">
    <header className="ag-header"><a href="/" className="ag-brand">Abelle <em>Studios</em></a><div className="ag-header-right">{phase === "open" ? <button className="ag-quiet" onClick={lock} disabled={busy}><LockKeyhole size={15}/> Lock gallery</button> : <span><LockKeyhole size={14}/> Private gallery</span>}</div></header>
    {phase === "loading" ? <section className="ag-gate"><p role="status">Opening gallery…</p></section> : phase !== "open" ? <section className="ag-gate"><div className="ag-gate-inner">
      <div className="ag-monogram">AS</div><p className="ag-kicker">Abelle Studios</p><h1>{phase === "locked" ? "Your moments, preserved." : "Gallery unavailable"}</h1>
      <p>{phase === "locked" ? "Enter the private access code shared by your photographer." : "Please contact Abelle Studios for help accessing your photographs."}</p>
      {phase === "locked" && <form onSubmit={unlock}><label htmlFor="access-code">Access code</label><input id="access-code" autoComplete="off" spellCheck={false} type="password" value={code} onChange={e => setCode(e.target.value)} required maxLength={80} placeholder="Enter your access code"/><button className="ag-primary" disabled={busy}>{busy ? "Unlocking…" : "Open gallery"}<ArrowRight size={17}/></button></form>}
      {error && <p className="ag-error" role="alert">{error}</p>}
    </div></section> : <>
      <section className="ag-hero">
        {cover && <Photo key={cover.id} slug={slug} photo={cover} fallback={first?.id !== cover.id ? first : null} className="ag-cover" loading="eager"/>}
        <div className="ag-hero-copy"><p className="ag-kicker">Your private collection</p><h1>{gallery.title}</h1>{gallery.shootDate && <p>{dateLabel(gallery.shootDate)}</p>}<p className="ag-subcopy">Captured with love. Yours to keep.</p></div>
      </section>
      <section className="ag-collection">
        <div className="ag-toolbar"><div><h2>Photographs</h2><p>{photos.length}{gallery.nextPage ? "+" : ""} photos · Original-quality downloads</p></div><div className="ag-filters"><button aria-pressed={!onlyFavourites} onClick={() => setOnlyFavourites(false)}>All photos</button><button aria-pressed={onlyFavourites} onClick={() => setOnlyFavourites(true)}><Heart size={16}/> Favourites ({favourites.length})</button></div></div>
        {error && <p role="alert" className="ag-error">{error}</p>}
        <div className="ag-grid">{visible.map(photo => <article className="ag-tile" key={photo.id}>
          <button className="ag-image-button" onClick={() => setActive(photo.id)} aria-label={"View " + photo.name}><Photo slug={slug} photo={photo}/></button>
          <div className="ag-tile-tools"><span title={photo.name}>{photo.name}</span><button aria-label={(favourites.includes(photo.id) ? "Remove favourite " : "Favourite ") + photo.name} aria-pressed={favourites.includes(photo.id)} onClick={() => toggle(photo.id)}><Heart size={17} fill={favourites.includes(photo.id) ? "currentColor" : "none"}/></button><a aria-label={"Download original " + photo.name} href={api(slug, "download", { file: photo.id })}><ArrowDownToLine size={17}/></a></div>
        </article>)}</div>
        {!visible.length && <div className="ag-empty">{onlyFavourites ? "No favourites selected yet." : "No photographs available yet."}</div>}
        {gallery.nextPage && !onlyFavourites && <button className="ag-more ag-quiet" disabled={busy} onClick={async () => { setBusy(true); try { await loadGallery(gallery.nextPage); } catch { setError("Unable to load more photographs."); } finally { setBusy(false); } }}>{busy ? "Loading…" : "Load more photographs"}</button>}
      </section>
    </>}
    <footer className="ag-footer"><span>Abelle Studios</span><span>San Jose, Antique · Philippines</span></footer>
    {activePhoto && <div role="dialog" aria-modal="true" aria-label={activePhoto.name} className="ag-lightbox" onClick={() => setActive(null)}><div className="ag-lightbox-panel" onClick={e => e.stopPropagation()}><div className="ag-lightbox-top"><span>{activePhoto.name}</span><button autoFocus aria-label="Close photograph" onClick={() => setActive(null)}><X size={24}/></button></div><Photo key={activePhoto.id} slug={slug} photo={activePhoto}/><div className="ag-lightbox-bottom"><button disabled={photos[0]?.id === active} aria-label="Previous photograph" onClick={() => setActive(photos[photos.findIndex(p => p.id === active) - 1]?.id)}><ArrowLeft size={20}/></button><a href={api(slug, "download", { file: active })}><ArrowDownToLine size={18}/> Download original</a><button disabled={photos.at(-1)?.id === active} aria-label="Next photograph" onClick={() => setActive(photos[photos.findIndex(p => p.id === active) + 1]?.id)}><ArrowRight size={20}/></button></div></div></div>}
  </main>;
}
