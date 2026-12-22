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

export const nav = { shop: 'Shop', cart: 'Cart', terms: 'Terms', privacy: 'Privacy' };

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
  draftNote: 'Draft in plain language. To be checked by a lawyer before launch.',
};

export const privacy = {
  title: 'Privacy Notice',
  updated: 'Last updated: 18 December 2026',
  sections: [
    ['Who we are', `${business.legal}, trading as ${business.name}. This notice is given under the Personal Data Protection Act 2010 (PDPA) of Malaysia.`],
    ['What we collect', 'Your name, phone number, email address, delivery address, the items you order and your payment reference.'],
    ['Why we collect it', 'To process and deliver your order, to confirm your payment, to tell you about your order, and to keep the records that the law requires.'],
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
  nav: { orders: 'Orders', sale: 'Walk-in sale', stock: 'Stock', settings: 'Settings', logout: 'Log out' },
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
  settings: {
    title: 'Settings (owner only)', ownerOnly: 'Only the owner can open this page.',
    productsTitle: 'Products and prices', priceHint: 'Price in RM. Empty = "Coming soon" (cannot be ordered).',
    active: 'On the website', save: 'Save', saved: 'Saved.',
    deliveryTitle: 'Delivery fees', deliveryHint: 'In RM. Empty minimum fee = no delivery to this zone. Extra 0 = no extra. A drip box counts as one bag.',
    feeZone: 'Zone', feeMin: 'Minimum fee', feeIncluded: 'Bags included', feeExtra: 'Extra per bag after that',
    rulesTitle: 'Business rules', rulesHint: 'Values are in JSON form: text in "double quotes", numbers plain, true / false.',
  },
  error: 'Error',
};
