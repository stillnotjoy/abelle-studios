export const CUSTOM_PACKAGE_ID = "__custom_package__";
export const DEFAULT_CUSTOM_DURATION = 30;
export const MAX_PACKAGE_PRICE = 1000000;

export function validPrice(value) {
  if (typeof value !== "number" && typeof value !== "string") return false;
  if (String(value).trim() === "") return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 && amount <= MAX_PACKAGE_PRICE &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 0.000001;
}

export function validDuration(value) {
  const duration = Number(value);
  return Number.isInteger(duration) && duration >= 1 && duration <= 720;
}

export const roundPrice = value => Math.round(Number(value) * 100) / 100;

export function validateBasePackage(form, selectedPackage) {
  if (form.packageId === CUSTOM_PACKAGE_ID) {
    const name = typeof form.customPackageName === "string" ? form.customPackageName.trim() : "";
    if (!name || name.length > 120) return "Enter a custom package name (up to 120 characters).";
    if (!validPrice(form.customPackagePrice)) return "Enter a valid custom package price from ₱0 to ₱1,000,000 (up to two decimal places).";
    if (!validDuration(form.customPackageDuration)) return "Enter a session duration from 1 to 720 minutes.";
    return "";
  }
  if (!selectedPackage) return "Choose an available package.";
  if (form.priceOverrideEnabled !== true && !validPrice(selectedPackage.default_price)) return "The selected package has an invalid price. Enter a special price or update the catalogue.";
  const override = form.priceOverride;
  if (form.priceOverrideEnabled === true && !validPrice(override)) return "Enter a valid special price from ₱0 to ₱1,000,000 (up to two decimal places).";
  return "";
}

export function basePriceForForm(form, selectedPackage) {
  const value = form.packageId === CUSTOM_PACKAGE_ID ? form.customPackagePrice :
    form.priceOverrideEnabled === true ? form.priceOverride : selectedPackage?.default_price;
  return validPrice(value) ? roundPrice(value) : 0;
}

export function bookingPackageDetails(form, selectedPackage, additionalItems) {
  const error = validateBasePackage(form, selectedPackage);
  if (error) throw new Error(error);
  const custom = form.packageId === CUSTOM_PACKAGE_ID;
  const basePrice = basePriceForForm(form, selectedPackage);
  const duration = custom ? Number(form.customPackageDuration) : Number(selectedPackage.duration_minutes || 40);
  const durationMinutes = duration + additionalItems.reduce((total, item) => total + (item.durationMinutes || 0), 0);
  if (!validDuration(durationMinutes)) throw new Error("The combined session duration must be between 1 and 720 minutes.");
  return {
    version: 1,
    mode: custom ? "CUSTOM" : "CATALOGUE",
    packageId: custom ? null : String(selectedPackage.id),
    name: custom ? form.customPackageName.trim() : selectedPackage.name,
    basePrice,
    baseDurationMinutes: duration,
    durationMinutes,
    priceOverridden: !custom && form.priceOverrideEnabled === true,
    additionalItems: additionalItems.map(item => ({
      type: item.type,
      packageId: item.packageId || null,
      name: item.name,
      price: item.price,
      durationMinutes: item.durationMinutes || 0,
    })),
  };
}

// Preserve today's booked price even if the public package price changes later.
export function restorePackageForm(booking, packages, parsedExtras, basePackage) {
  const details = booking.package_details;
  if (details?.version === 1) {
    const catalogue = details.mode === "CATALOGUE" && packages.find(pkg => String(pkg.id) === String(details.packageId));
    return {
      packageId: catalogue ? catalogue.id : CUSTOM_PACKAGE_ID,
      customPackageName: catalogue ? "" : details.name,
      customPackagePrice: catalogue ? "" : String(details.basePrice),
      customPackageDuration: String(details.baseDurationMinutes || DEFAULT_CUSTOM_DURATION),
      priceOverrideEnabled: Boolean(catalogue && (details.priceOverridden || Number(catalogue.default_price) !== Number(details.basePrice))),
      priceOverride: catalogue ? String(details.basePrice) : "",
      additionalItems: (details.additionalItems || []).map((item, index) => {
        const pkg = item.type === "PACKAGE" && packages.find(p => String(p.id) === String(item.packageId));
        return { id: "stored-item-" + index, type: pkg ? "PACKAGE" : "CUSTOM", packageId: pkg?.id || "", name: pkg ? "" : item.name, price: String(item.price) };
      }),
    };
  }
  if (!basePackage) return null;
  const storedBase = roundPrice(Number(booking.package_price || 0) - parsedExtras.additionalItems.reduce((sum, item) => sum + Number(item.price || 0), 0));
  return {
    packageId: basePackage.id,
    priceOverrideEnabled: validPrice(storedBase) && storedBase !== Number(basePackage.default_price),
    priceOverride: validPrice(storedBase) ? String(storedBase) : "",
    additionalItems: parsedExtras.additionalItems,
  };
}

// Existing catalogue bookings keep their original slot behaviour. New bookings with
// a saved duration reserve every hourly slot actually occupied by the session.
export function bookingBlockedTimes(booking) {
  const time = String(booking?.shoot_time || "").trim().slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(time)) return [];
  const start = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const duration = booking.package_details?.durationMinutes;
  const blocked = [time];
  if (validDuration(duration)) {
    for (let mins = 9 * 60; mins <= 17 * 60; mins += 60) {
      if (mins > start && mins < start + duration + 20) blocked.push(String(Math.floor(mins/60)).padStart(2,"0") + ":00");
    }
  }
  return blocked;
}
