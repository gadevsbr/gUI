import {
  createApp, computed, createStore, createResource, signal, effect,
  html, defineElement, Router, Route, push, list,
  Show, Switch, Match, Portal, on
} from "../../gui/index.js";

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------
const priceFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function formatPrice(value) {
  return priceFormatter.format(Number(value) || 0);
}

// ---------------------------------------------------------------------------
// 1. Reactive deep store for cart management
// ---------------------------------------------------------------------------
const store = createStore({
  cart: []
});

const toastMessage = signal("");
// Auto-clean the toast after a few seconds.
effect(() => {
  if (toastMessage.value) {
    const timer = setTimeout(() => { toastMessage.value = ""; }, 2800);
    return () => clearTimeout(timer);
  }
});

// Checkout is plain app state — no alert(), no page reload.
// "idle" -> "processing" -> "confirmed" (cart cleared, summary snapshot kept)
const checkoutStatus = signal("idle");
const lastOrderTotal = signal(0);
const lastOrderCount = signal(0);

const cartTotalCount = computed(() =>
  store.cart.reduce((sum, item) => sum + item.quantity, 0)
);
const cartTotalPrice = computed(() =>
  store.cart.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0)
);

function addToCart(product) {
  const existing = store.cart.find(i => String(i.id) === String(product.id));
  if (existing) {
    existing.quantity++;
  } else {
    store.cart.push({ ...product, quantity: 1 });
  }
  if (checkoutStatus.value === "confirmed") {
    checkoutStatus.value = "idle";
  }
  toastMessage.value = `${product.title} added to cart.`;
}

function removeFromCart(id) {
  store.cart = store.cart.filter(i => String(i.id) !== String(id));
}

function setQuantity(id, nextQuantity) {
  if (nextQuantity <= 0) {
    removeFromCart(id);
    return;
  }
  const target = store.cart.find(i => String(i.id) === String(id));
  if (target) {
    target.quantity = nextQuantity;
  }
}

function clearCart() {
  store.cart = [];
  toastMessage.value = "Cart cleared.";
}

function checkout() {
  if (store.cart.length === 0 || checkoutStatus.value === "processing") {
    return;
  }
  checkoutStatus.value = "processing";
  // Simulated payment round-trip; state drives every pixel of the result.
  setTimeout(() => {
    lastOrderTotal.value = cartTotalPrice.value;
    lastOrderCount.value = cartTotalCount.value;
    store.cart = [];
    checkoutStatus.value = "confirmed";
    toastMessage.value = "Order confirmed. Thank you!";
  }, 900);
}

// ---------------------------------------------------------------------------
// 2. Custom element via defineElement — reactivity encapsulated in <shop-card>
// ---------------------------------------------------------------------------
defineElement("shop-card", (props) => {
  const inCartQuantity = () => {
    const item = store.cart.find(i => String(i.id) === String(props.id));
    return item ? item.quantity : 0;
  };

  return html`
    <article class="product-card">
      <div class=${() => `product-media tone-${props.tone || "mint"}`}>
        <span class="product-monogram" aria-hidden="true">${() => props.monogram}</span>
        <span class="product-icon" aria-hidden="true">${() => props.icon}</span>
        <span class="product-category">${() => props.category}</span>
      </div>
      <div class="product-info">
        <h3>${() => props.title}</h3>
        <p class="product-blurb">${() => props.blurb}</p>
        <div class="product-meta">
          <p class="price">${() => formatPrice(props.price)}</p>
          <span class="stock-chip">
            ${() => (inCartQuantity() > 0 ? `${inCartQuantity()} in cart` : "In stock")}
          </span>
        </div>
        <button
          type="button"
          class="add-btn"
          aria-label=${() => `Add ${props.title} to cart`}
          on:click=${() => {
            addToCart({
              id: props.id,
              title: props.title,
              price: props.price,
              icon: props.icon,
              monogram: props.monogram,
              tone: props.tone,
            });
          }}
        >
          Add to Cart
        </button>
      </div>
    </article>
  `;
}, {
  attributes: ["id", "title", "price", "icon", "category", "blurb", "monogram", "tone"],
  shadow: false
});

// ---------------------------------------------------------------------------
// 3. Fake async catalog API showcasing createResource
// ---------------------------------------------------------------------------
const fetchProducts = async () => {
  await new Promise(r => setTimeout(r, 800)); // Natural network latency
  return [
    { id: 1, title: "RTX 5090 Ti GPU", price: 1999, icon: "👾", monogram: "RTX", tone: "mint", category: "Graphics", blurb: "Flagship raster and ray-tracing throughput for 4K high-refresh builds." },
    { id: 2, title: "Ryzen 9 9950X", price: 699, icon: "🧠", monogram: "R9", tone: "violet", category: "Processors", blurb: "Sixteen cores of compile-time and render-queue headroom." },
    { id: 3, title: "OLED Monitor 240Hz", price: 899, icon: "💻", monogram: "OLED", tone: "amber", category: "Displays", blurb: "True blacks, instant pixel response and a 240Hz refresh ceiling." },
    { id: 4, title: "Custom Mech Keyboard", price: 299, icon: "⌨️", monogram: "KB", tone: "violet", category: "Input", blurb: "Gasket-mounted plate, hot-swap switches and a machined case." },
    { id: 5, title: "Quantum Mouse 8k", price: 149, icon: "🖱️", monogram: "8K", tone: "mint", category: "Input", blurb: "8 kHz polling with a sensor that never second-guesses your hand." },
    { id: 6, title: "Studio Audio Interface", price: 399, icon: "🎙️", monogram: "AI", tone: "amber", category: "Audio", blurb: "Clean preamps and zero-latency monitoring for stream and studio." }
  ];
};
const products = createResource(null, fetchProducts);

// Search query signal + derived, filtered catalog
const searchQuery = signal("");

const filteredProducts = computed(() => {
  const all = products.value || [];
  const query = searchQuery.value.toLowerCase().trim();
  if (!query) return all;
  return all.filter(p =>
    p.title.toLowerCase().includes(query) ||
    p.category.toLowerCase().includes(query)
  );
});

// ---------------------------------------------------------------------------
// 4. View components
// ---------------------------------------------------------------------------
function CatalogSkeleton() {
  return html`
    <div class="grid" aria-hidden="true">
      ${[0, 1, 2, 3, 4, 5].map(() => html`
        <div class="product-card skeleton-card">
          <div class="skeleton skeleton-media"></div>
          <div class="product-info">
            <div class="skeleton skeleton-line skeleton-line--title"></div>
            <div class="skeleton skeleton-line"></div>
            <div class="skeleton skeleton-line skeleton-line--short"></div>
            <div class="skeleton skeleton-button"></div>
          </div>
        </div>
      `)}
    </div>
  `;
}

function Home() {
  return html`
    <section class="hero">
      <p class="eyebrow">gUI showcase · store + resource + router</p>
      <h1>Future <em>Tech</em> Shop</h1>
      <p class="hero-copy">
        A complete storefront rendered by the gUI runtime alone — deep reactive
        store, async catalog resource, hash routing, keyed lists and a portal
        toast. No framework, no Virtual DOM, no build step.
      </p>
      <ul class="hero-chips" aria-label="Runtime primitives used on this page">
        <li>createStore</li>
        <li>createResource</li>
        <li>defineElement</li>
        <li>Router</li>
        <li>list</li>
        <li>Portal</li>
      </ul>
    </section>

    <section class="catalog" aria-labelledby="catalog-heading">
      <div class="catalog-head">
        <div>
          <p class="eyebrow">Catalog</p>
          <h2 id="catalog-heading">Hardware modules</h2>
        </div>
        <p class="results-count" role="status" aria-live="polite">
          ${() => products.loading
            ? "Loading catalog…"
            : `${filteredProducts.value.length} of ${(products.value || []).length} products`}
        </p>
      </div>

      <div class="search-bar">
        <label class="search-label" for="product-search">Search products</label>
        <div class="search-field">
          <span class="search-glyph" aria-hidden="true">⌕</span>
          <input
            id="product-search"
            type="search"
            placeholder="Search by name or category…"
            autocomplete="off"
            value=${() => searchQuery.value}
            on:input=${on(searchQuery)}
          />
          ${Show({
            when: () => searchQuery.value.length > 0,
            children: () => html`
              <button
                type="button"
                class="search-clear"
                aria-label="Clear search"
                on:click=${() => { searchQuery.value = ""; }}
              >
                Clear
              </button>
            `
          })}
        </div>
      </div>

      <div class="products-container" aria-busy=${() => (products.loading ? "true" : "false")}>
        ${Switch([
          Match({
            when: () => products.loading,
            children: () => html`
              <p class="sr-only" role="status">Loading hardware modules…</p>
              ${CatalogSkeleton()}
            `
          }),
          Match({
            when: () => products.error,
            children: () => html`
              <div class="state-panel state-panel--error" role="alert">
                <p class="eyebrow">Catalog unavailable</p>
                <h3>We could not load the hardware modules.</h3>
                <p>The async resource reported an error. Your cart is untouched — try the request again.</p>
                <button
                  type="button"
                  class="btn btn--primary"
                  on:click=${() => { products.refetch().catch(() => {}); }}
                >
                  Retry loading catalog
                </button>
              </div>
            `
          }),
          Match({
            when: () => filteredProducts.value.length === 0,
            children: () => html`
              <div class="state-panel">
                <p class="eyebrow">No matches</p>
                <h3>Nothing matches “${() => searchQuery.value}”.</h3>
                <p>Try a shorter term, or clear the search to see the full catalog again.</p>
                <button
                  type="button"
                  class="btn btn--primary"
                  on:click=${() => { searchQuery.value = ""; }}
                >
                  Clear search
                </button>
              </div>
            `
          })
        ], () => html`
          <div class="grid">
            ${list(
              () => filteredProducts.value,
              "id",
              (item) => html`<shop-card
                id=${() => item.value.id}
                title=${() => item.value.title}
                price=${() => item.value.price}
                icon=${() => item.value.icon}
                category=${() => item.value.category}
                blurb=${() => item.value.blurb}
                monogram=${() => item.value.monogram}
                tone=${() => item.value.tone}>
              </shop-card>`
            )}
          </div>
        `)}
      </div>
    </section>
  `;
}

function CartItem(item) {
  return html`
    <li class="cart-item">
      <div class=${() => `ci-media tone-${item.value.tone || "mint"}`} aria-hidden="true">
        <span class="ci-monogram">${() => item.value.monogram}</span>
        <span class="ci-icon">${() => item.value.icon}</span>
      </div>
      <div class="ci-details">
        <h3>${() => item.value.title}</h3>
        <p class="ci-unit">${() => formatPrice(item.value.price)} each</p>
        <button
          type="button"
          class="ci-remove"
          aria-label=${() => `Remove ${item.value.title} from cart`}
          on:click=${() => removeFromCart(item.value.id)}
        >
          Remove
        </button>
      </div>
      <div class="ci-controls">
        <div class="qty-controls" role="group" aria-label=${() => `Quantity for ${item.value.title}`}>
          <button
            type="button"
            class="qty-btn"
            aria-label=${() => `Decrease quantity of ${item.value.title}`}
            on:click=${() => setQuantity(item.value.id, item.value.quantity - 1)}
          >−</button>
          <span class="qty-value" aria-live="polite" aria-label=${() => `Quantity: ${item.value.quantity}`}>
            ${() => item.value.quantity}
          </span>
          <button
            type="button"
            class="qty-btn"
            aria-label=${() => `Increase quantity of ${item.value.title}`}
            on:click=${() => setQuantity(item.value.id, item.value.quantity + 1)}
          >+</button>
        </div>
        <p class="ci-subtotal">${() => formatPrice(Number(item.value.price) * item.value.quantity)}</p>
      </div>
    </li>
  `;
}

function Cart() {
  return html`
    <section class="cart-page" aria-labelledby="cart-heading">
      <div class="catalog-head">
        <div>
          <p class="eyebrow">Checkout</p>
          <h2 id="cart-heading">Your cart</h2>
        </div>
        <a class="btn btn--ghost" href="#/">Continue shopping</a>
      </div>

      ${Switch([
        Match({
          when: () => checkoutStatus.value === "confirmed",
          children: () => html`
            <div class="state-panel state-panel--success" role="status">
              <p class="eyebrow">Order confirmed</p>
              <h3>Thanks — your hardware is on its way.</h3>
              <p>
                ${() => lastOrderCount.value} item${() => (lastOrderCount.value === 1 ? "" : "s")}
                · total ${() => formatPrice(lastOrderTotal.value)}.
                This demo keeps everything in reactive state; no payment was taken.
              </p>
              <button
                type="button"
                class="btn btn--primary"
                on:click=${() => { checkoutStatus.value = "idle"; push("/"); }}
              >
                Back to catalog
              </button>
            </div>
          `
        }),
        Match({
          when: () => store.cart.length > 0,
          children: () => html`
            <div class="cart-layout">
              <ul class="cart-items">
                ${list(() => store.cart, "id", CartItem)}
              </ul>

              <aside class="cart-summary" aria-labelledby="summary-heading">
                <p class="eyebrow">Summary</p>
                <h3 id="summary-heading">Order total</h3>
                <dl class="summary-rows">
                  <div>
                    <dt>Items</dt>
                    <dd>${() => cartTotalCount.value}</dd>
                  </div>
                  <div>
                    <dt>Subtotal</dt>
                    <dd>${() => formatPrice(cartTotalPrice.value)}</dd>
                  </div>
                  <div>
                    <dt>Shipping</dt>
                    <dd class="summary-free">Free</dd>
                  </div>
                  <div class="summary-total">
                    <dt>Total</dt>
                    <dd>${() => formatPrice(cartTotalPrice.value)}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  class="checkout-btn"
                  disabled=${() => checkoutStatus.value === "processing"}
                  on:click=${checkout}
                >
                  ${() => (checkoutStatus.value === "processing" ? "Processing…" : "Checkout now")}
                </button>
                <button
                  type="button"
                  class="btn btn--ghost btn--block"
                  disabled=${() => checkoutStatus.value === "processing"}
                  on:click=${clearCart}
                >
                  Clear cart
                </button>
                <p class="summary-note">
                  Checkout is simulated with store state and a toast — watch the
                  badge and totals settle without a reload.
                </p>
              </aside>
            </div>
          `
        })
      ], () => html`
        <div class="state-panel">
          <p class="eyebrow">Empty cart</p>
          <h3>No hardware detected yet.</h3>
          <p>Add something from the catalog and it will appear here, priced and counted live.</p>
          <a class="btn btn--primary" href="#/">Browse the catalog</a>
        </div>
      `)}
    </section>
  `;
}

function NotFound() {
  return html`
    <section class="state-panel not-found">
      <p class="eyebrow">404</p>
      <h2>Coordinates not found.</h2>
      <p>That hash route does not exist in this shop.</p>
      <a class="btn btn--primary" href="#/">Back to catalog</a>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// 5. Root component: chrome + hash router + portal toast
//    Cross-page links use paths relative to /demo/ecommerce/ on Pages;
//    in-app navigation stays on the #/ and #/cart hash routes.
// ---------------------------------------------------------------------------
function App() {
  return html`
    <header class="navbar">
      <a class="brand" href="#/" aria-label="gShop catalog home">
        <span class="brand-mark" aria-hidden="true">g</span>
        <span class="brand-name">gShop</span>
        <span class="brand-tag">zero-build demo</span>
      </a>

      <nav class="site-nav" aria-label="gUI site">
        <a href="../../">Site home</a>
        <a href="../../demo/">Runtime demo</a>
        <a href="../../benchmark/">Benchmark</a>
      </nav>

      <nav class="shop-nav" aria-label="Shop">
        <a class="shop-link" href="#/">Catalog</a>
        <a
          class="cart-trigger"
          href="#/cart"
          aria-label=${() => `Cart, ${cartTotalCount.value} item${cartTotalCount.value === 1 ? "" : "s"}`}
        >
          <span aria-hidden="true">Cart</span>
          <span class="badge" aria-hidden="true">${() => cartTotalCount.value}</span>
        </a>
      </nav>
    </header>

    <main class="layout">
      ${Router({ mode: "hash", fallback: NotFound }, [
        Route({ path: "/" }, Home),
        Route({ path: "/cart" }, Cart)
      ])}
    </main>

    <footer class="site-footer">
      <p>
        Built with the gUI runtime only — signals, a deep store and exact DOM
        bindings. <a href="../../">Back to site home</a>
      </p>
    </footer>

    ${Portal(document.body, () => html`
      ${Show({
        when: () => !!toastMessage.value,
        children: () => html`
          <div class="toast-portal">
            <div class="toast" role="status" aria-live="polite">${() => toastMessage.value}</div>
          </div>
        `
      })}
    `)}
  `;
}

// Spin the engine up!
createApp("#app", App);
