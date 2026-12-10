export default function BookingForm({
  bookingForm,
  bookingPackages,
  selectedBookingPackage,
  updateBookingForm,
  bookingSlots,
  isCheckingSlots,
  availableSlots,
  setBookingForm,
  paymentOption,
  setPaymentOption,
  discountCode,
  setDiscountCode,
  validatedDiscount,
  setValidatedDiscount,
  discountMessage,
  setDiscountMessage,
  isCheckingDiscount,
  checkDiscountCode,
  paymentSummary,
  submitBookingPreview,
  selectedPackagePrice,
  selectedPackageDeposit,
}) {
  return (
    <>
      <p className="drawer-intro">
        Choose your package, preferred date, and available time. Your
        selected slot will be secured once the required payment has been
        received.
      </p>

      <form className="drawer-form" onSubmit={submitBookingPreview}>
        <label>
          <span>Package</span>
          <select
            name="packageId"
            value={bookingForm.packageId}
            onChange={updateBookingForm}
            required
          >
            {bookingPackages.map((pkg) => (
              <option key={pkg.id} value={pkg.id}>
                {pkg.title} - {pkg.price}
              </option>
            ))}
          </select>
        </label>

        <div className="drawer-selected-package">
          <strong>{selectedBookingPackage.title}</strong>
          <p>{selectedBookingPackage.desc}</p>
          <span>{selectedBookingPackage.price}</span>
        </div>

        <div className="drawer-two-col">
          <label>
            <span>Preferred date</span>
            <input
              type="date"
              name="date"
              value={bookingForm.date}
              onChange={updateBookingForm}
              required
            />
          </label>

          <label>
            <span>Selected time</span>
            <input
              type="text"
              value={
                bookingForm.time
                  ? bookingSlots.find(
                      (slot) => slot.value === bookingForm.time
                    )?.label
                  : "Choose below"
              }
              readOnly
            />
          </label>
        </div>

        {bookingForm.date && (
          <div className="drawer-slot-picker">
            <span>Available times</span>

            {isCheckingSlots ? (
              <p className="drawer-small-note">Checking available times...</p>
            ) : availableSlots.length > 0 ? (
              <div className="drawer-slot-grid">
                {availableSlots.map((slot) => (
                  <button
                    type="button"
                    key={slot.value}
                    className={
                      bookingForm.time === slot.value
                        ? "drawer-slot active"
                        : "drawer-slot"
                    }
                    onClick={() =>
                      setBookingForm((current) => ({
                        ...current,
                        time: slot.value,
                      }))
                    }
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            ) : (
              <p className="drawer-small-note">
                Sorry, all slots are booked for this date. Please choose
                another date.
              </p>
            )}
          </div>
        )}

        <label>
          <span>Full name</span>
          <input
            type="text"
            name="name"
            value={bookingForm.name}
            onChange={updateBookingForm}
            required
          />
        </label>

        <div className="drawer-two-col">
          <label>
            <span>Mobile number</span>
            <input
              type="tel"
              name="phone"
              value={bookingForm.phone}
              onChange={updateBookingForm}
              required
            />
          </label>

          <label>
            <span>Email address</span>
            <input
              type="email"
              name="email"
              value={bookingForm.email}
              onChange={updateBookingForm}
              required
            />
          </label>
        </div>

        <label>
          <span>Notes / theme / special request</span>
          <textarea
            name="notes"
            value={bookingForm.notes}
            onChange={updateBookingForm}
            placeholder="Tell us about your shoot idea, number of people, or preferred setup."
          />
        </label>

        <div className="drawer-field">
          <span className="drawer-field-title">Choose your payment option</span>

          <div className="payment-options">
            {[
              {value:"gcash_full",label:"Pay in full via GCash",description:"Receive our GCash QR code by email and pay the full package amount."},
              {value:"gotyme_full",label:"Pay in full via GoTyme Bank",description:"Receive our GoTyme Bank QR code by email and pay the full package amount."},
              {value:"dp_gcash_balance_instudio",label:"Pay deposit via GCash",description:`Pay ₱${selectedPackageDeposit.toLocaleString()} via GCash and settle the balance at the studio.`},
              {value:"dp_gotyme_balance_instudio",label:"Pay deposit via GoTyme Bank",description:`Pay ₱${selectedPackageDeposit.toLocaleString()} via GoTyme Bank and settle the balance at the studio.`},
            ].map(option => (
              <label key={option.value} className={paymentOption === option.value ? "payment-option-card active" : "payment-option-card"}>
                <input type="radio" name="paymentOption" value={option.value} checked={paymentOption === option.value} onChange={event => setPaymentOption(event.target.value)} />
                <span><strong>{option.label}</strong><small>{option.description}</small></span>
              </label>
            ))}
          </div>

        {paymentOption.endsWith("_full") && (
  <div className="discount-code-box">
    <label htmlFor="discountCode">Discount Code</label>
    <input
      id="discountCode"
      type="text"
      value={discountCode}
      onChange={(event) => {
        setDiscountCode(event.target.value);
        setValidatedDiscount(null);
        setDiscountMessage("");
      }}
      placeholder="Enter discount code"
    />

    <div className="discount-code-actions">
      <button
        type="button"
        className="discount-check-btn"
        onClick={checkDiscountCode}
        disabled={isCheckingDiscount || !discountCode.trim()}
      >
        {isCheckingDiscount ? "Checking..." : "Apply Code"}
      </button>
    </div>

    {discountMessage && (
      <p className={validatedDiscount ? "discount-valid" : "discount-invalid"}>
        {discountMessage}
      </p>
    )}
  </div>
)}
        </div>

        <div className="drawer-payment-preview">
          <div>
            <span>Package price</span>
            <strong>₱{selectedPackagePrice.toLocaleString()}</strong>
          </div>

          {paymentSummary.discountAmount > 0 && (
            <div>
              <span>Discount applied</span>
              <strong>-₱{paymentSummary.discountAmount.toLocaleString()}</strong>
            </div>
          )}

          <div>
            <span>Payment method</span>
            <strong>
              {paymentOption.includes("gotyme") ? "GoTyme Bank" : "GCash"}                  </strong>
          </div>

          <div className="drawer-payment-total">
            <span>
              {paymentOption.endsWith("_full")
                ? "Full payment now"
: "Deposit due now"}                  </span>
            <strong>₱{paymentSummary.amountDueToday.toLocaleString()}</strong>
          </div>

          <div>
            <span>Remaining balance</span>
            <strong>₱{paymentSummary.remainingBalance.toLocaleString()}</strong>
          </div>
        </div>

        <button className="btn btn-dark full" disabled={!bookingForm.time}>
          Submit Booking Request
        </button>

        <p className="drawer-small-note">
          We’ll email your selected payment QR code and instructions. Your slot is held for 2 hours. Reply to the email with proof of payment and your booking reference before the hold expires. Your booking is confirmed only after verification.
        </p>
      </form>
    </>
  );
}
