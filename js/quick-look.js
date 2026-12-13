// A "quick look" overlay so a product can be previewed from the marketplace/category
// grid without leaving it for the full product page. Loaded only when someone
// actually opens one (see the dynamic import in marketplace.js's productCard), so it
// never adds weight to a page where nobody uses it.
import { formatPrice, text } from './marketplace.js';

let overlay = null;
let lastFocused = null;

function build() {
  overlay = document.createElement('div');
  overlay.className = 'quick-look-overlay';
  const panel = document.createElement('div');
  panel.className = 'quick-look-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Quick look');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'quick-look-close';
  close.setAttribute('aria-label', 'Close quick look');
  close.textContent = '×';
  const image = document.createElement('img');
  image.alt = '';
  const body = document.createElement('div');
  body.className = 'quick-look-body';
  const title = document.createElement('h2');
  const price = document.createElement('p');
  price.className = 'product-price';
  const meta = document.createElement('p');
  const description = document.createElement('p');
  const link = document.createElement('a');
  link.className = 'button button--primary';
  body.append(title, price, meta, description, link);
  panel.append(close, image, body);
  overlay.append(panel);
  document.body.append(overlay);

  function closeQuickLook() {
    overlay.classList.remove('is-open');
    if (lastFocused) { lastFocused.focus(); lastFocused = null; }
  }
  close.addEventListener('click', closeQuickLook);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) closeQuickLook(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && overlay.classList.contains('is-open')) closeQuickLook(); });

  return { overlay, panel, image, title, price, meta, description, link, closeButton: close, close: closeQuickLook };
}

let refs;

export function openQuickLook(product, trigger) {
  if (!refs) refs = build();
  lastFocused = trigger instanceof HTMLElement ? trigger : document.activeElement;
  refs.image.src = text(product.image, 'Visuamall/bgg3.avif');
  refs.image.alt = text(product.name, 'Product image');
  refs.title.textContent = text(product.name, 'Unnamed product');
  refs.price.textContent = formatPrice(product.price) || 'Contact vendor for price';
  refs.meta.textContent = [text(product.categoryId, 'general').replaceAll('-', ' '), text(product.availability, 'Contact vendor').replaceAll('_', ' ')].join(' | ');
  refs.description.textContent = text(product.description, 'Ask the vendor for more information about this product.');
  refs.link.href = `product.html?id=${encodeURIComponent(product.id)}`;
  refs.link.textContent = 'View full details';
  refs.overlay.classList.add('is-open');
  refs.closeButton.focus();
}
