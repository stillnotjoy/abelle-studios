import { useEffect, useState } from "react";
import { adminFetch } from "./adminApi";
import "./PackagesCRM.css";

const EMPTY_FORM = {
  name: "",
  description: "",
  defaultPrice: "",
  defaultDeposit: "",
  durationMinutes: "60",
  inclusions: "",
  imageUrl: "",
  color: "#4F46E5",
  isActive: true,
  displayOrder: "0",
};

async function readJsonResponse(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The server returned an invalid response: ${text}`);
  }
}

const formatMoney = (amount) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(amount || 0));

function PackagePhoto({ pkg }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="crm-package-photo">
      {pkg.image_url && !failed ? (
        <img src={pkg.image_url} alt={pkg.name + " package photo"} onError={() => setFailed(true)} />
      ) : (
        <span>No photo</span>
      )}
    </div>
  );
}

function PackageRow({ pkg, updating, onEdit, onToggle, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  const inclusionsId = "package-inclusions-" + pkg.id;
  return (
    <article className="crm-package-row">
      <PackagePhoto key={pkg.image_url || "no-photo"} pkg={pkg} />
      <div className="crm-package-info">
        <div className="crm-package-title">
          <h3>{pkg.name}</h3>
          <span className={"crm-package-status " + (pkg.is_active ? "is-active" : "is-inactive")}>
            {pkg.is_active ? "Active" : "Inactive"}
          </span>
        </div>
        {pkg.description && <p>{pkg.description}</p>}
        {pkg.inclusions && (
          <button type="button" className="crm-package-inclusions-toggle" aria-expanded={expanded} aria-controls={inclusionsId} onClick={() => setExpanded(current => !current)}>
            {expanded ? "Hide inclusions" : "View inclusions"} <span aria-hidden="true">{expanded ? "−" : "+"}</span>
          </button>
        )}
      </div>
      <dl className="crm-package-metrics">
        <div><dt>Price</dt><dd className="crm-package-price">{formatMoney(pkg.default_price)}</dd></div>
        <div><dt>Deposit</dt><dd>{formatMoney(pkg.default_deposit)}</dd></div>
        <div><dt>Duration</dt><dd>{Number(pkg.duration_minutes || 60)} min</dd></div>
      </dl>
      <div className="crm-package-actions">
        <button type="button" className="crm-package-edit" onClick={() => onEdit(pkg)} disabled={updating}>Edit</button>
        <details className="crm-package-more" name="package-actions">
          <summary aria-label={"More actions for " + pkg.name} title="More actions">⋯</summary>
          <div className="crm-package-more-menu">
            <button type="button" disabled={updating} onClick={() => onToggle(pkg)}>
              {pkg.is_active ? "Disable" : "Enable"}
            </button>
            <button type="button" className="crm-package-delete" disabled={updating} onClick={() => onDelete(pkg)}>Delete</button>
          </div>
        </details>
      </div>
      {pkg.inclusions && (
        <div className="crm-package-inclusions" id={inclusionsId} hidden={!expanded}>
          <h4>Inclusions</h4>
          <ul>{String(pkg.inclusions).split(/\r?\n/).filter(line => line.trim()).map((line, index) => <li key={index}>{line.trim().replace(/^[-•]\s*/, "")}</li>)}</ul>
        </div>
      )}
    </article>
  );
}

function PackagesTab() {
  const [packages, setPackages] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [updatingPackageId, setUpdatingPackageId] = useState(null);
  const [editingPackageId, setEditingPackageId] = useState(null);
  const loadPackages = async () => {
    try {
      setIsLoading(true);
      const response = await adminFetch("/api/admin-packages");
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || "Could not load packages.");
      setPackages(data.packages || []);
    } catch (error) {
      console.error("Package load failed:", error);
      alert(error.message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadPackages();
  }, []);

  const updateForm = (event) => {
    const { name, value, type, checked } = event.target;
    setForm((current) => ({
      ...current,
      [name]: type === "checkbox" ? checked : value,
    }));
  };

  const startEditingPackage = (pkg) => {
  setEditingPackageId(pkg.id);

  setForm({
    name: pkg.name || "",
    description: pkg.description || "",
    defaultPrice: String(pkg.default_price ?? ""),
    defaultDeposit: String(pkg.default_deposit ?? ""),
    durationMinutes: String(pkg.duration_minutes ?? 60),
    inclusions: pkg.inclusions || "",
    imageUrl: pkg.image_url || "",
    color: pkg.color || "#4F46E5",
    isActive: Boolean(pkg.is_active),
    displayOrder: String(pkg.display_order ?? 0),
  });

  setShowForm(true);

  window.scrollTo({
    top: 0,
    behavior: "smooth",
  });
};

const cancelEditingPackage = () => {
  setEditingPackageId(null);
  setForm(EMPTY_FORM);
  setShowForm(false);
};

const savePackage = async (event) => {
  event.preventDefault();

  if (!form.name.trim()) {
    alert("Please enter a package name.");
    return;
  }

  if (form.defaultPrice === "") {
    alert("Please enter the package price.");
    return;
  }

  const isEditing = Boolean(editingPackageId);

  try {
    setIsSaving(true);

    const response = await adminFetch("/api/admin-packages", {
      method: isEditing ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        isEditing
          ? {
              id: editingPackageId,
              ...form,
            }
          : form
      ),
    });

    const data = await readJsonResponse(response);

    if (!response.ok) {
      throw new Error(
        data.error ||
          (isEditing
            ? "Could not update package."
            : "Could not save package.")
      );
    }

    setEditingPackageId(null);
    setForm(EMPTY_FORM);
    setShowForm(false);

    await loadPackages();

    alert(isEditing ? "Package updated." : "Package saved.");
  } catch (error) {
    console.error(
      isEditing ? "Package update failed:" : "Package save failed:",
      error
    );

    alert(error.message);
  } finally {
    setIsSaving(false);
  }
};
 

  const togglePackageStatus = async (pkg) => {
    const nextStatus = !pkg.is_active;
    const action = nextStatus ? "enable" : "disable";
    if (!window.confirm(`Are you sure you want to ${action} "${pkg.name}"?`)) return;

    try {
      setUpdatingPackageId(pkg.id);
      const response = await adminFetch("/api/admin-packages", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: pkg.id, isActive: nextStatus }),
      });
      const data = await readJsonResponse(response);
      if (!response.ok) throw new Error(data.error || `Could not ${action} package.`);
      setPackages((current) =>
        current.map((item) =>
          item.id === pkg.id ? { ...item, is_active: nextStatus } : item
        )
      );
    } catch (error) {
      console.error("Package status update failed:", error);
      alert(error.message);
    } finally {
      setUpdatingPackageId(null);
    }
  };

  const deletePackage = async (pkg) => {
  const confirmed = window.confirm(
    `Permanently delete "${pkg.name}"?\n\nThis cannot be undone. Packages with booking history cannot be deleted.`
  );

  if (!confirmed) {
    return;
  }

  try {
    setUpdatingPackageId(pkg.id);

    const response = await adminFetch("/api/admin-packages", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: pkg.id,
      }),
    });

    const data = await readJsonResponse(response);

    if (!response.ok) {
      throw new Error(
        data.error || "Could not delete package."
      );
    }

    if (editingPackageId === pkg.id) {
      setEditingPackageId(null);
      setForm(EMPTY_FORM);
      setShowForm(false);
    }

    await loadPackages();

    alert("Package deleted successfully.");
  } catch (error) {
    console.error("Package deletion failed:", error);
    alert(error.message);
  } finally {
    setUpdatingPackageId(null);
  }
};

  return (
    <section className="admin-panel crm-packages-panel">
      <div className="crm-packages-toolbar">
        <div><h2>Studio packages</h2><p>{isLoading ? "Loading packages…" : `${packages.length} ${packages.length === 1 ? "package" : "packages"} · ${packages.filter(pkg => pkg.is_active).length} active`}</p></div>
  <button
    type="button"
    className="admin-btn admin-btn-primary"
    onClick={() => {
      setEditingPackageId(null);
      setForm(EMPTY_FORM);
      setShowForm(true);
    }}
  >
    + Add Package
  </button>
</div>

      {showForm && (
        <form className="package-admin-form crm-package-form" onSubmit={savePackage}>
          <h3>{editingPackageId ? "Edit package" : "Add a package"}</h3>
          <div className="admin-form-grid">
            <label>Package Name<input name="name" value={form.name} onChange={updateForm} placeholder="Example: Graduation Portrait" required /></label>
            <label>Package Price<input name="defaultPrice" type="number" min="0" step="0.01" value={form.defaultPrice} onChange={updateForm} placeholder="499" required /></label>
          </div>
          <div className="admin-form-grid">
            <label>Required Deposit<input name="defaultDeposit" type="number" min="0" step="0.01" value={form.defaultDeposit} onChange={updateForm} placeholder="0" /></label>
            <label>Duration in Minutes<input name="durationMinutes" type="number" min="1" value={form.durationMinutes} onChange={updateForm} /></label>
          </div>
          <label>Short Description<textarea name="description" value={form.description} onChange={updateForm} placeholder="A short description of this package." /></label>
          <label>Package Inclusions<textarea name="inclusions" value={form.inclusions} onChange={updateForm} placeholder="Example: 1-hour session, 10 edited photos, one backdrop..." /></label>
          <div className="admin-form-grid">
            <label>Image URL<input name="imageUrl" type="text" value={form.imageUrl} onChange={updateForm} placeholder="https://..." /></label>
            <label>Card Colour<input name="color" type="color" value={form.color} onChange={updateForm} /></label>
          </div>
          <div className="admin-form-grid">
            <label>Display Order<input name="displayOrder" type="number" min="0" value={form.displayOrder} onChange={updateForm} /></label>
            <label className="admin-checkbox-field"><input name="isActive" type="checkbox" checked={form.isActive} onChange={updateForm} />Active and available for bookings</label>
          </div>
          <div className="crm-package-form-actions">
          <button
  type="submit"
  className="admin-btn admin-btn-primary"
  disabled={isSaving}
>
  {isSaving
    ? editingPackageId
      ? "Updating..."
      : "Saving..."
    : editingPackageId
      ? "Update Package"
      : "Save Package"}
</button>

<button
  type="button"
  className="admin-btn admin-btn-secondary"
  onClick={cancelEditingPackage}
  disabled={isSaving}
>
  Cancel
</button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="admin-empty">Loading packages...</div>
      ) : packages.length === 0 ? (
        <div className="admin-empty">No packages found. Add your first package above.</div>
      ) : (
        <div className="crm-package-list">
          {packages.map((pkg) => (
            <PackageRow
              key={pkg.id}
              pkg={pkg}
              updating={updatingPackageId === pkg.id}
              onEdit={startEditingPackage}
              onToggle={togglePackageStatus}
              onDelete={deletePackage}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default PackagesTab;
