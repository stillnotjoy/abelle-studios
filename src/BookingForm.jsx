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
  isSubmittingBooking,
}) {
  return (
    <>
      <p className="drawer-intro">
        Choose your package, preferred date, and available time. Your
        booking will be confirmed only after the studio verifies your full payment.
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
              { value: "cash_at_studio", label: "Pay cash in the office", description: "Pay the full package price at Abelle Studios. Your requested schedule is subject to availability and staff approval after payment." },
              { value: "online_transfer", label: "Pay online", description: "Pay the full package price via GCash or GoTyme. Payment instructions will be emailed to you. Send your proof of payment within the 2-hour hold period; the studio will verify it before confirming your session." },
            ].map((option) => (
              <label className={paymentOption === option.value ? "payment-option-card active" : "payment-option-card"} key={option.value}>
                <input type="radio" name="paymentOption" value={option.value}
                  checked={paymentOption === option.value}
                  onChange={(event) => setPaymentOption(event.target.value)} />
                <span><strong>{option.label}</strong><small>{option.description}</small></span>
              </label>
            ))}
          </div>

        {paymentOption === "online_transfer" && (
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
              {paymentOption === "online_transfer" ? "Online — GCash or GoTyme" : "Cash at the office"}
            </strong>
          </div>

          <div className="drawer-payment-total">
            <span>
              {paymentOption === "online_transfer" ? "Full payment due" : "Full price payable at office"}
            </span>
            <strong>₱{paymentSummary.amountDueToday.toLocaleString()}</strong>
          </div>

          <div>
            <span>Balance after payment</span>
            <strong>₱{paymentSummary.remainingBalance.toLocaleString()}</strong>
          </div>
        </div>

        <button className="btn btn-dark full" disabled={!bookingForm.time || isSubmittingBooking}>
          {isSubmittingBooking ? "Submitting..." : "Submit Booking Request"}
        </button>

        <p className="drawer-small-note">
          {paymentOption === "online_transfer"
            ? "Pay through one of the QR codes provided in your payment instructions. Your booking remains pending until we verify your payment."
            : "Nothing is charged online. Please pay at the office; your booking remains pending until the studio approves it."}
        </p>
      </form>
    </>
  );
}
