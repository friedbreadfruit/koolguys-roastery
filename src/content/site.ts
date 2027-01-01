// ALL user-facing text of the web pages is in this file.
// (Emails, Telegram messages and API error messages are in supabase/functions/api/lib/content.ts.)
// Never put costs, margins or wholesale prices here.

export const business = {
  name: 'Kool Guys Coffee Roastery',
  legal: 'Kool Guys Coffee Industries, SSM 202603314615 (RA0141815-K)',
  address: 'No. G-6, Enigma Square, Jalan Puteri 3A/5, Bandar Bukit Mahkota, 43000 Kajang, Selangor',
  email: 'koolguyscoffeeroastery@gmail.com',
  phone: '+60 19-400 2602', // operation line, public
  instagram: 'https://www.instagram.com/koolguysroastery.my/',
};

export const nav = { shop: 'Shop', cart: 'Cart', wholesale: 'Wholesale', events: 'Events', terms: 'Terms', privacy: 'Privacy' };

export const shop = {
  title: 'Coffee',
  intro: 'Fresh roasted coffee from Kajang. Order here, then collect at our roastery or get it delivered.',
  loading: 'Loading...',
  loadError: 'We cannot load the coffee list now. Reload the page.',
  comingSoon: 'Coming soon',
  soldOut: 'Sold out',
  inStock: 'In stock',
  lowStock: (n: number) => `Only ${n} left`,
  grind: 'Grind',
  qty: 'Quantity',
  add: 'Add to cart',
  added: 'Added to cart.',
  bag: (g: number | null) => (g ? `${g}g bag` : ''),
};

export const cart = {
  already: (no: string) => `We already have your order ${no}. The email from us has your private order link.`,
  title: 'Your cart',
  empty: 'Your cart is empty.',
  backToShop: 'Back to the shop',
  remove: 'Remove',
  subtotal: 'Subtotal',
  delivery: 'Delivery',
  total: 'Total',
  calculating: 'Calculating...',
  detailsTitle: 'Your details',
  name: 'Name',
  phone: 'Phone (Malaysia)',
  phoneHint: 'Example: 012-345 6789',
  email: 'Email',
  emailHint: 'We send your order link and updates here.',
  fulfilment: 'How do you want your coffee?',
  pickup: 'Pickup at our roastery (free)',
  deliveryOption: 'Delivery',
  deliveryOff: 'Delivery is not available yet.',
  address1: 'Address line 1',
  address2: 'Address line 2',
  city: 'City',
  state: 'State',
  postcode: 'Postcode',
  note: 'Note for us (optional)',
  consent: 'I agree that Kool Guys Coffee Roastery uses my details to process this order, as written in the',
  consentLink: 'Privacy Notice',
  submit: 'Place order',
  submitting: 'Sending your order...',
  payInfo: 'Payment is by DuitNow on the next page. We hold your coffee while you pay.',
};

export const order = {
  title: 'Your order',
  loading: 'Loading your order...',
  notFound: 'There is nothing to show for this link. Check the link in your email, or contact us.',
  number: 'Order',
  status: {
    pending_payment: 'Waiting for your payment',
    pending_review: 'Payment reference received. We are checking it.',
    paid: 'Payment confirmed. We are preparing your order.',
    ready_pickup: 'Ready for pickup',
    ready_delivery: 'Shipped',
    completed: 'Completed. Thank you.',
    cancelled: 'Cancelled',
  } as Record<string, string>,
  payTitle: 'Pay by DuitNow',
  payStep1: 'Scan this QR code with your banking app. On a phone: save the QR image, then open it from the QR scan screen of your banking app.',
  saveQr: 'Save QR image',
  payStep1Transfer: 'Open your banking app and transfer to the account below.', // used when no QR image is set
  payStep2: (amount: string) => `Pay exactly ${amount}.`,
  payStep3: 'Type the payment reference from your banking app below.',
  payTo: 'Pay to',
  payBy: 'Pay before',
  payByNote: 'After this time, an unpaid order is cancelled.',
  refLabel: 'Payment reference',
  refSubmit: 'Send reference',
  refSent: 'Thank you. We received your reference. We will confirm your payment soon.',
  pickupAt: 'Pickup at',
  deliverTo: 'Delivery to',
  tracking: 'Tracking number',
  saveLink: 'Keep this page. It is your private link to this order.',
};

// ---------------------------------------------------------------- bean subscription

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const bagsText = (n: number) => plural(n, 'bag');

export const subscribe = {
  title: 'Bean subscription',
  intro: 'Pay once. Take your 200g bags when you want them, all at once or in parts.',
  loading: 'Loading...',
  loadError: 'We cannot load the plans now. Reload the page.',
  closed: 'The bean subscription is not open yet. Come back soon.',
  shopCard: 'Drink coffee every week? Save with a bean subscription.',
  shopCardLink: 'See the plans',
  chooseTerm: '1. Choose a term',
  choosePlan: '2. Choose a plan',
  term: (m: number, extra: number) => plural(m, 'month') + (extra > 0 ? ` (extra ${extra}% off)` : ''),
  plan: (name: string, bags: number, months: number) => `${name} – ${bagsText(bags)}${months > 1 ? ' each month' : ''}`,
  perBag: 'Price per bag', bags: 'Bags in total', full: 'Normal price', saving: 'You save', total: 'You pay once',
  howTitle: 'How it works',
  how: (days: number, months: number, lead: number, cap: string) => [
    months === 1
      ? `Your bags are valid for ${days} days from the day we confirm your payment.`
      : `Each month you get a new set of bags. A new month starts every ${days} days. The bags of each month are valid for ${days} days.`,
    'Bags that you do not claim in that time expire. We do not refund them and they do not move to the next month.',
    `Pick up at our roastery for free, or book a delivery for a fee. Book at least ${lead} hours before.`,
    `Coffees up to ${cap} are included. For a dearer coffee you pay only the difference.`,
    'There is no automatic payment. You decide if you want to renew.',
  ],
  detailsTitle: '3. Your details',
  emailHint: 'We send your private link here. Check that it is correct.',
  acceptExpiry: (days: number) => `I understand that unclaimed bags expire ${days} days after each month starts and are not refunded.`,
  consent: 'I agree that Kool Guys Coffee Roastery uses my details for this subscription, as written in the',
  termsNote: 'The subscription rules are in the',
  submit: 'Continue to payment', submitting: 'Sending...',
  fullTitle: 'All places are taken',
  fullText: 'We keep the number of subscribers small so that every bag is fresh. Leave your details and we will contact you when a place is free.',
  already: (no: string) => `You already have subscription ${no}. The email from us has your private link. If you cannot find it, contact us.`,
  waitSubmit: 'Join the waitlist', waitDone: 'You are on the waitlist. We will contact you when a place is free.',
};

export const my = {
  title: 'My coffee',
  loading: 'Loading...',
  notFound: 'There is nothing to show for this link. Check the link, or contact us.',
  sub: 'Subscription', hello: (name: string) => `Hello ${name}`,
  waitReview: 'Payment reference received. We are checking it. Your plan starts when we confirm it.',
  waitPay: 'Waiting for your payment', cancelled: 'This subscription is cancelled.',
  activeNoLink: 'Your payment is confirmed and your plan is active. For your safety, this link does not show your bags. We sent your private link to the email address of the subscriber. If you did not get it, contact us or ask at our counter.',
  deliverTo: 'Delivery to',
  left: (n: number) => `${bagsText(n)} left`,
  noneLeft: 'You have no bags left.',
  grant: (left: number, bags: number) => `${left} of ${bagsText(bags)} left`,
  month: (n: number, of: number) => `Month ${n} of ${of}`,
  expires: (date: string, days: number) => `Use by ${date} (${days === 0 ? 'today is the last day' : `${plural(days, 'day')} left`})`,
  expired: 'Expired', next: (date: string) => `Your next month starts on ${date}.`, ended: 'Ended',
  qrTitle: 'At the counter', qrText: 'Show this code to our staff.', qrPrivate: 'This page is private. Do not share the link or the code.',
  bookTitle: 'Book a claim', bookText: 'Choose your coffee and a day. We hold the bags for you.',
  coffee: 'Coffee', grind: 'Grind', qty: 'Bags', addLine: 'Add another coffee', removeLine: 'Remove',
  topUp: (rm: string) => ` (+${rm} each)`, soldOut: ' – sold out',
  tooLate: (n: number, date: string) => `You cannot book online for ${bagsText(n)}: the last day is ${date}, and a booking needs more time. Take ${n === 1 ? 'it' : 'them'} at our roastery before the end of that day.`,
  noCoffee: 'All coffees are sold out now. Contact us and we will tell you when the next roast is ready.',
  method: 'How do you want your bags?', date: 'Day', dateHint: (d: string) => `From ${d}, and not after your bags expire.`,
  bookSubmit: 'Book', booked: (no: string) => `Booking ${no} is saved.`,
  due: (rm: string) => `To pay: ${rm}`, nothingDue: 'Nothing to pay.',
  topUpLine: 'Coffee difference', deliveryLine: 'Delivery',
  historyTitle: 'Bookings and claims', none: 'No claims yet.',
  claimStatus: { booked: 'Booked', ready: 'Ready for pickup', collected: 'Collected', shipped: 'Shipped', cancelled: 'Cancelled' } as Record<string, string>,
  cancel: 'Cancel this booking', cancelAsk: 'Cancel this booking? The bags go back to your plan.', cancelDone: 'The booking is cancelled.',
  payClaim: 'Pay for this booking', payClaimNote: { delivery: 'We ship after we confirm your payment.', pickup: 'You can also pay when you collect.' } as Record<string, string>,
  claimReview: 'Payment reference received. We are checking it.',
  tgTitle: 'Reminders', tgOn: 'Telegram reminders are on.', tgButton: 'Get reminders on Telegram', tgHint: 'Telegram opens. Tap Start to finish.',
  renew: 'Renew', renewText: 'Buy the same plan again, or choose another one.',
};

// ---------------------------------------------------------------- enquiry pages
// NO prices, NO price list and NO tiers on these pages. Staff send them on WhatsApp.

export const enquiry = {
  phone: 'Phone or WhatsApp number (Malaysia)',
  consent: 'I agree that Kool Guys Coffee Roastery uses my details to answer this enquiry, as written in the',
  submit: 'Send and open WhatsApp',
  submitting: 'Sending...',
  doneTitle: 'Thank you. We have your enquiry.',
  doneText: 'WhatsApp opens now with your answers. Send the message there, and our team will reply.',
  doneNoWhatsapp: 'Our team will contact you on your phone number.',
  openWhatsapp: 'Open WhatsApp',
  failWhatsapp: 'You can also send your enquiry directly on WhatsApp:',
  failGeneric: 'We cannot send your enquiry now. Check your internet connection and try again.',
  loading: 'Loading...',
};

export const wholesale = {
  title: 'Wholesale coffee',
  intro: 'We supply cafes and offices with fresh roasted coffee from our roastery in Kajang.',
  how: 'Tell us about your business in the 4 fields below. Then WhatsApp us for the wholesale plan. Our team sends it to you there.',
  business: 'Cafe or business name',
  area: 'Area',
  areaHint: 'Example: Kajang, Bangsar, Johor Bahru',
  kg: 'Estimated kg per month',
  kgHint: 'An estimate is enough. Example: 10',
  waIntro: 'Hi Kool Guys, please send me the wholesale plan.',
  waLabels: { business: 'Business', area: 'Area', phone: 'Phone', kg: 'Estimated kg per month' },
};

export const events = {
  title: 'Coffee for your event',
  intro: 'We bring coffee to your event, or teach your group to brew. We serve coffee only, no food.',
  how: 'Choose a package and tell us about your event. Then WhatsApp opens with your answers, and our team sends you a quotation there.',
  packagesTitle: 'Packages',
  none: 'We do not take event enquiries on this page now. Contact us on WhatsApp or by email.',
  loadError: 'We cannot load the packages now. Reload the page.',
  name: 'Name',
  package: 'Package',
  date: 'Event date',
  dateHint: (days: number, first: string) => `The earliest date is ${first} (${days} days from today).`,
  venue: 'Venue or area',
  guests: 'Number of guests',
  message: 'Message (optional)',
  waIntro: 'Hi Kool Guys, I have an event enquiry.',
  waLabels: { name: 'Name', phone: 'Phone', package: 'Package', date: 'Event date', venue: 'Venue or area', guests: 'Guests', message: 'Message' },
};

export const footer = { contact: 'Contact', pickupPoint: 'Roastery and pickup point' };

export const terms = {
  title: 'Terms of Sale',
  updated: 'Last updated: 18 December 2026',
  sections: [
    ['About us', `This website is operated by ${business.legal}, trading as ${business.name}, ${business.address}.`],
    ['Orders', 'An order is accepted when we confirm your payment. Prices are in Malaysian Ringgit (RM). We can refuse or cancel an order if a product is not available or if a price is clearly wrong. In that case we refund any payment in full.'],
    ['Payment', 'Payment is by DuitNow. After you pay, type your payment reference on your order page. We hold the coffee in your order for a limited time, shown on your order page. If we do not receive a payment in that time, the order is cancelled.'],
    ['Pickup', `Pickup is free at ${business.address}. We tell you by email when your order is ready.`],
    ['Delivery', 'The delivery fee depends on your postcode and, for some areas, on the number of bags. The fee is shown before you place the order. Delivery times are estimates from the courier.'],
    ['Freshness', 'Coffee is a fresh food product. Each bag shows its roast date.'],
    ['Returns and refunds', 'Because coffee is a food product, we do not accept returns of opened bags. If your order arrives damaged or is not what you ordered, contact us within 7 days with a photo. We then replace it or refund it.'],
    ['Contact', `Email ${business.email}.`],
  ] as [string, string][],
  // Shown on /terms only when the subscription is open (setting subscription_enabled).
  subscriptionTitle: 'Bean subscription',
  subscription: [
    'A plan is paid in full before the first claim. The plan starts on the date that we confirm the payment.',
    'The bags of each month are valid for 30 days from the start of that month. Bags that are not claimed in 30 days expire. We do not refund or carry over expired bags.',
    'We send reminders 7 days and 2 days before the expiry. It is the customer\'s responsibility to claim in time, also if a reminder does not arrive.',
    'The customer can take all bags at payment, or book claims. A booking must be made at least 24 hours before pickup or dispatch, so that we can roast or pack the coffee.',
    `Pickup at ${business.address} is free. Delivery has a fee for each claim, by postcode zone, shown before the customer confirms.`,
    'A coffee priced above the plan price is available if the customer pays the difference at the claim.',
    'If a coffee is sold out, we supply a coffee of equal or higher value.',
    'A plan is personal. It cannot be transferred or exchanged for cash.',
    // Clause 9: the partners must confirm this rule before the subscription opens.
    '[TO CONFIRM] For a 3-month plan, a cancellation refunds only the months not yet started, at the 1-month plan price minus what was used.',
    'We can stop new sign-ups when we reach our limit.',
    // The partners must decide this rule before the subscription opens.
    '[TO CONFIRM] If a customer paid a coffee difference for a pickup and did not collect the bags before they expired, we refund the difference.',
  ],
  draftNote: 'Draft in plain language. To be checked by a lawyer before launch.',
};

export const privacy = {
  title: 'Privacy Notice',
  updated: 'Last updated: 2 January 2027',
  sections: [
    ['Who we are', `${business.legal}, trading as ${business.name}. This notice is given under the Personal Data Protection Act 2010 (PDPA) of Malaysia.`],
    ['What we collect', 'Your name, phone number, email address, delivery address, the items you order and your payment reference. If you send a wholesale or an event enquiry: your business name, your area and the details of your event. If you turn on Telegram reminders: your Telegram chat ID.'],
    ['Why we collect it', 'To process and deliver your order, to confirm your payment, to tell you about your order or subscription, to answer your enquiry, and to keep the records that the law requires.'],
    ['Who receives it', 'Our staff, our courier (name, phone and address, for a delivery), and the service providers that run this website and send our emails. We do not sell your data.'],
    ['How long we keep it', 'As long as we need it for the purposes above and for our legal and tax records.'],
    ['Your choices', `You can ask to see or correct your personal data, or to limit how we use it. Email ${business.email}. If you do not give the data marked as required, we cannot process your order.`],
    ['Contact', `Email ${business.email}.`],
  ] as [string, string][],
  draftNote: 'Draft in plain language. To be checked by a lawyer before launch.',
};

// ---------------------------------------------------------------- staff POS

export const pos = {
  title: 'Kool Guys POS',
  login: { title: 'Staff login', email: 'Email', password: 'Password', submit: 'Log in', failed: 'Login failed. Check your email and password.', notStaff: 'This account is not a staff account.' },
  nav: { orders: 'Orders', sale: 'Walk-in sale', stock: 'Stock', claim: 'Claim', bookings: 'Bookings', subscriptions: 'Subscriptions', leads: 'Leads', dashboard: 'Overview', settings: 'Settings', logout: 'Log out' },
  orders: {
    title: 'Orders', refresh: 'Refresh', none: 'No orders.',
    filters: { open: 'Open', pending_payment: 'To pay', paid: 'Paid', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled', all: 'All' } as Record<string, string>,
    markPaid: 'Mark paid', ready: 'Ready', completed: 'Completed', cancel: 'Cancel', newLink: 'New customer link',
    confirmPaid: (no: string, total: string, ref: string) => `Did you see ${total} in the bank for ${no}?\nReference: ${ref || '(none)'}`,
    tracking: 'Tracking number (leave empty if none):',
    cancelReason: 'Reason for the cancel:',
    linkIs: 'New link (the old link is now dead). Send it to the customer:',
    toConfirm: 'Reference received - check the bank', ref: 'Payment ref', noRef: 'no reference yet', web: 'Web', walkIn: 'Walk-in',
  },
  sale: {
    title: 'Walk-in sale', lines: 'Sale', empty: 'Tap a product to add it.', total: 'Total', payment: 'Payment',
    cash: 'Cash', duitnow: 'DuitNow', ref: 'Reference (optional)', submit: 'Complete sale', clear: 'Clear',
    done: (no: string, total: string) => `Sale ${no} saved. Total ${total}.`, noPrice: 'no price', left: 'left',
  },
  stock: {
    title: 'Stock', available: 'Available', reserved: 'Reserved for orders', price: 'Price',
    batchTitle: 'Add a roast batch (packed bags)', product: 'Product', roastDate: 'Roast date', roastedKg: 'Roasted kg (optional)',
    bags: 'Bags packed', greenLot: 'Green lot (optional)', note: 'Note', addBatch: 'Add batch',
    adjustTitle: 'Adjust stock', adjustQty: 'Change (+ or -)', adjustReason: 'Reason (required)', adjust: 'Adjust',
    movements: 'Last 100 movements', saved: 'Saved.',
  },
  claim: {
    title: 'Claim bags', search: 'Scan the customer QR code, or type a phone number or a name', find: 'Find', scan: 'Scan QR code', stopScan: 'Stop the camera',
    noCamera: 'The camera does not start. Permit the camera in the browser, or search by phone.', notFound: 'No subscriber found.',
    left: (n: number) => `${bagsText(n)} left`, lines: 'This claim', empty: 'Tap a coffee to add it.', over: 'More bags than the customer has left.',
    noStock: 'no stock', topUp: 'Customer pays now', submit: 'Confirm claim', clear: 'Clear',
    done: (no: string, n: number, left: number) => `Claim ${no} saved: ${bagsText(n)}. ${bagsText(left)} left.`,
    unsure: 'The connection failed. We do not know if the claim was saved. Press "Try again" (it cannot take the bags two times), or press "Check" to load the customer again.', again: 'Try again', check: 'Check',
    savedReload: (no: string, n: number) => `Claim ${no} is saved: ${bagsText(n)}. The page did not reload. Search the customer again.`,
    emailIs: 'Email', noEmail: 'no email (no reminders, no link by email)', setEmail: 'Change email', setEmailAsk: 'New email of the customer (empty = no email). The old links stop working and you get a new link:',
    blocked: 'The link of this customer is blocked. "New customer link" opens it again.',
    open: 'Open bookings', newLink: 'New customer link', newLinkAsk: 'Make a new link? The old link and the old QR code stop working.', linkIs: 'New link. Send it to the customer:',
    revoke: 'Block link', revokeAsk: 'Block the link of this customer? Nobody can open the page until you make a new link.', revoked: 'The link is blocked.',
  },
  bookings: {
    title: 'Bookings', refresh: 'Refresh', none: 'No open bookings.', show: { open: 'Open', closed: 'Last 50 closed' } as Record<string, string>,
    ready: 'Ready', collect: 'Collected', ship: 'Shipped', cancel: 'Cancel', confirmPay: 'Mark paid', tracking: 'Tracking number (leave empty if none):',
    cancelReason: 'Reason for the cancel (the customer sees it):', due: (rm: string) => `To pay: ${rm}`, paid: (rm: string) => `Paid: ${rm}`,
    askPaid: (no: string, rm: string, ref: string) => `Did you see ${rm} in the bank for ${no}?\nReference: ${ref || '(none)'}`,
    counter: (rm: string, ref: string) => (ref ? `The customer sent the payment reference ${ref}. If the money is in the bank, press Cancel here and use "Mark paid" first.\n\n` : '') + `The customer must pay ${rm} now. Type c for cash or d for DuitNow:`,
    loss: 'The last day of these bags is over, but the customer booked in time. If you cancel now, the customer loses the bags. It is better to hand them over or to ship them. Cancel anyway?', late: 'late',
  },
  subscriptions: {
    title: 'Subscriptions', refresh: 'Refresh', none: 'No subscriptions.',
    filters: { pending_payment: 'To pay', active: 'Active', ended: 'Ended', cancelled: 'Cancelled' } as Record<string, string>,
    markPaid: 'Mark paid', cancel: 'Cancel', open: 'Open customer', cancelReason: 'Reason for the cancel (the customer sees it):',
    cancelActive: 'This plan is active and paid. A cancel removes all bags that are left and stops the next months. You must make a refund by hand. Continue?',
    confirmPaid: (no: string, rm: string, ref: string) => `Did you see ${rm} in the bank for ${no}?\nReference: ${ref || '(none)'}\n\nThe plan starts now.`,
    otherEmail: (e: string) => `This phone number already belongs to a subscriber with ${e ? `another email (${e})` : 'no email'}. The bags go to that subscriber.`,
    samePerson: (e: string) => `Is ${e} the same person? Call the phone number to check.\n\nOK = yes: this email gets the private link and the reminders.\nCancel = no, or not sure: the plan starts, but this email cannot open the page of the subscriber.`,
    sellTitle: 'Sell a plan at the counter', sell: 'Paid – start the plan', plan: 'Plan', payment: 'Payment',
    consent: 'The customer read the Privacy Notice and agrees.', accept: 'The customer understands that unclaimed bags expire and are not refunded.',
    sold: (no: string, rm: string) => `Plan ${no} is active. Total ${rm}.`, noPrice: 'You cannot sell plans yet: Bad Habit has no price. Set it in Settings.',
    linkIs: 'Private link of the customer. Send it to the customer now:', waitTitle: 'Waitlist', waitNone: 'The waitlist is empty.', contacted: 'Contacted', closed: 'Remove',
  },
  dashboard: {
    title: 'Subscription overview', subscribers: 'Active subscribers', toConfirm: 'Plans that wait for payment', unclaimed: 'Bags we owe now (not claimed)', booked: 'Bags booked, not handed over',
    future: 'Bags we owe in later months', stock: 'Bags on the shelf that fit the plan',
    short: 'Warning: the shelf has fewer bags than you owe now. Roast before the bags expire.',
    expiring: 'Bags that expire in 7 days', expiringNone: 'No bags expire in the next 7 days.', whatsapp: 'Send WhatsApp',
    message: (name: string, n: number, date: string) => `Hello ${name}, this is Kool Guys Coffee Roastery. You have ${bagsText(n)} left in your bean subscription. ${n === 1 ? 'It expires' : 'They expire'} on ${date}. Do you want to pick up, or shall we deliver?`,
    roast: 'Bags for booked claims, by day', roastNone: 'No booked claims.', day: 'Day', coffee: 'Coffee', bags: 'Bags', customer: 'Customer', left: 'Days left',
  },
  settings: {
    plansTitle: 'Subscription plans', plansHint: 'A change applies to new plans only. The price of one bag = the price of Bad Habit.', planBags: 'Bags each month', planDiscount: 'Discount %', planActive: 'On sale',
    title: 'Settings (owner only)', ownerOnly: 'Only the owner can open this page.',
    productsTitle: 'Products and prices', priceHint: 'Price in RM. Empty = "Coming soon" (cannot be ordered).',
    active: 'On the website', inPlan: 'In the subscription', save: 'Save', saved: 'Saved.',
    deliveryTitle: 'Delivery fees', deliveryHint: 'In RM. Empty minimum fee = no delivery to this zone. Extra 0 = no extra. A drip box counts as one bag.',
    feeZone: 'Zone', feeMin: 'Minimum fee', feeIncluded: 'Bags included', feeExtra: 'Extra per bag after that',
    rulesTitle: 'Business rules', rulesHint: 'Values are in JSON form: text in "double quotes", numbers plain, true / false.',
  },
  error: 'Error',
};

// ---------------------------------------------------------------- staff POS: leads (Stage 3)

export const posLeads = {
  title: 'Leads', refresh: 'Refresh', none: 'No leads here.',
  types: { all: 'All', wholesale: 'Wholesale', event: 'Events', waitlist: 'Waitlist' } as Record<string, string>,
  statuses: { open: 'Open', new: 'New', contacted: 'Contacted', sampled: 'Sampled', won: 'Won', lost: 'Lost', all: 'All' } as Record<string, string>,
  statusName: { new: 'New', contacted: 'Contacted', sampled: 'Sampled', won: 'Won', lost: 'Lost' } as Record<string, string>,
  typeName: { wholesale: 'Wholesale', event: 'Event', waitlist: 'Subscription waitlist' } as Record<string, string>,
  source: { web: 'website', staff: 'typed in by staff' } as Record<string, string>,
  fields: {
    business: 'Business', name: 'Name', area: 'Area', phone: 'Phone', email: 'Email', kg_per_month: 'Kg per month', plan: 'Plan',
    package_name: 'Package', event_date: 'Event date', venue: 'Venue or area', guests: 'Guests', message: 'Message',
  } as Record<string, string>,
  status: 'Status', owner: 'Owner', noOwner: 'No owner', notes: 'Notes', save: 'Save', saved: 'Saved.',
  whatsapp: 'WhatsApp this lead',
  waHello: (who: string) => `Hi ${who}, this is Kool Guys Coffee Roastery. Thank you for your enquiry.`,
  count: (n: number) => `${n} ${n === 1 ? 'lead' : 'leads'}`,
};

export const posPackages = {
  title: 'Event packages',
  hint: 'The /events page shows the active packages. Do not put prices here: staff send the quotation on WhatsApp.',
  name: 'Name', description: 'Description', sort: 'Order', active: 'Active', save: 'Save', saved: 'Saved.',
  newCode: 'Code of a new package (capital letters, for example TEAM_DAY)', add: 'Add package',
};
