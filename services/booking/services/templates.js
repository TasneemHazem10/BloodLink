'use strict';

// Booking data (donor name, drive title, venue) is typed by users, so escape
// it before it goes into the email HTML.
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

const page = (title, content) => `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#fff5f5;padding:24px">
<div style="max-width:560px;margin:auto;background:white;border-radius:14px;padding:24px;border:1px solid #ffd9d9">
<h2 style="color:#b3121c">${title}</h2>${content}
<p style="color:#666;font-size:12px">Blood Donation Drive Organizer - class project.</p></div></body></html>`;

// "City Health Centre, Nasr City, Cairo" (older bookings without an area
// still read naturally).
function place(booking) {
  return [booking.venue, booking.area, booking.city || 'Cairo'].filter(Boolean).join(', ');
}

function confirmation(booking) {
  return {
    subject: `Booking confirmed: ${booking.driveTitle}`,
    html: page('Your seat is confirmed', `<p>Hi ${esc(booking.donorName)},</p>
      <p>You are booked for <strong>${esc(booking.driveTitle)}</strong> on <strong>${esc(booking.driveDate)}</strong>,
      ${esc(booking.startTime)}-${esc(booking.endTime)} at ${esc(place(booking))}.</p>
      <p>Booking reference: <code>${esc(booking.id)}</code></p>
      <p>Please bring a photo ID and eat before donating.</p>`),
    text: `Hi ${booking.donorName}, you are booked for ${booking.driveTitle} on ${booking.driveDate}, `
      + `${booking.startTime}-${booking.endTime} at ${place(booking)}. Booking reference: ${booking.id}.`
  };
}

function reminder(booking) {
  return {
    subject: `Reminder: donation tomorrow - ${booking.driveTitle}`,
    html: page('Donation tomorrow', `<p>Hi ${esc(booking.donorName)},</p>
      <p>A reminder for <strong>${esc(booking.driveTitle)}</strong> tomorrow (${esc(booking.driveDate)}),
      ${esc(booking.startTime)}-${esc(booking.endTime)} at ${esc(place(booking))}.</p>`),
    text: `Hi ${booking.donorName}, a reminder for ${booking.driveTitle} tomorrow (${booking.driveDate}), `
      + `${booking.startTime}-${booking.endTime} at ${place(booking)}.`
  };
}

function cancellation(booking) {
  return {
    subject: `Booking cancelled: ${booking.driveTitle}`,
    html: page('Your booking was cancelled', `<p>Hi ${esc(booking.donorName)},</p>
      <p>Your booking for ${esc(booking.driveTitle)} on ${esc(booking.driveDate)} was cancelled and the seat was released.</p>`),
    text: `Hi ${booking.donorName}, your booking for ${booking.driveTitle} on ${booking.driveDate} was cancelled and the seat was released.`
  };
}

module.exports = { confirmation, reminder, cancellation };
