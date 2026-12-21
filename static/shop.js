/*
 * Shows what's for sale in the Square Online store. The cart and checkout are Square's:
 * each item links to its page there, and the cart is kept as people go back and forth.
 *
 * This reads the public feed that the store's own pages use. It needs no key, but Square
 * doesn't document it, so if it ever changes visitors still get a link to the store.
 */
const STORE_URL = "https://lloydsrecords.square.site/s/shop";
const CART_URL = "https://lloydsrecords.square.site/s/cart";
const FEED_URL = "https://cdn5.editmysite.com/app/store/api/v28/editor/users/152227007/sites/452372756758733651/products";

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if(className) {
    node.className = className;
  }
  node.append(...children);
  return node;
}

function link(text, href) {
  const node = el("a", "", text);
  node.href = href;
  return node;
}

async function fetchProducts() {
  const products = [];
  let page = 1;
  let pages = 1;
  while(page <= pages) {
    const response = await fetch(`${FEED_URL}?page=${page}&per_page=100&include=images,skus`);
    if(!response.ok) {
      throw new Error(`Square store feed failed (HTTP ${response.status})`);
    }
    const json = await response.json();
    products.push(...json.data);
    pages = json.meta.pagination.total_pages;
    page++;
  }
  return products
    .filter((product) => product.visibility === "visible")
    .sort((a, b) => b.created_date.localeCompare(a.created_date)); // newest first
}

const isSoldOut = (sku) => sku.sold_out || (sku.inventory_tracking_enabled && sku.inventory <= 0);

/**
 * Sizes on one line per color (or whatever the options are): the first option's
 * choices, grouped by the rest. [["Blue", [{ choice: "XL", soldOut: false }, ...]], ...]
 */
function groupSkus(skus) {
  const groups = new Map();
  skus.forEach((sku) => {
    const choices = ((sku.option_choices || {}).data || []).map((option) => option.choice);
    const [first, ...rest] = choices.length > 0 ? choices : [sku.name];
    const group = rest.join(", ");
    if(!groups.has(group)) {
      groups.set(group, []);
    }
    groups.get(group).push({ choice: first, soldOut: isSoldOut(sku) });
  });
  return Array.from(groups);
}

function renderPrice(price, onSale) {
  const node = el("p", "price");
  if(onSale) {
    node.append(el("s", "", price.regular_low_formatted), " ");
  }
  node.append(price.low === price.high ? price.low_formatted : `${price.low_formatted} – ${price.high_formatted}`);
  return node;
}

function renderOptions(skus) {
  const list = el("ul", "options");
  groupSkus(skus).forEach(([group, choices]) => {
    const line = el("li", "", group ? `${group}: ` : "");
    choices.forEach(({ choice, soldOut }) => {
      const node = el(soldOut ? "s" : "span", "", choice);
      if(soldOut) {
        node.title = "Sold out";
      }
      line.append(node, " ");
    });
    list.append(line);
  });
  return list;
}

function renderProduct(product) {
  const skus = ((product.skus || {}).data || []).slice().sort((a, b) => a.display_order - b.display_order);
  const soldOut = skus.length > 0 ? skus.every(isSoldOut) : product.badges.out_of_stock;
  const item = el("li", "product");

  const image = ((product.images || {}).data || [])[0];
  if(image) {
    const img = el("img", "");
    img.alt = product.name;
    img.loading = "lazy";
    img.width = image.width;
    img.height = image.height;
    img.sizes = "(max-width: 600px) 100vw, 300px";
    img.srcset = `${image.absolute_urls["640"]} 640w, ${image.absolute_urls["1280"]} 1280w`;
    img.src = image.absolute_urls["640"];
    const photo = link("", product.absolute_site_link);
    // the name below links to the same place
    photo.tabIndex = -1;
    photo.setAttribute("aria-hidden", "true");
    photo.append(img);
    item.append(photo);
  }

  item.append(el("h2", "", link(product.name, product.absolute_site_link)), renderPrice(product.price, product.on_sale));
  if(product.short_description) {
    item.append(el("p", "", product.short_description));
  }
  if(skus.length > 1) {
    item.append(renderOptions(skus));
  }
  if(soldOut) {
    item.append(el("p", "", "Sold out"));
  } else {
    const text = skus.length > 1 ? "Choose & add to cart" : "Add to cart";
    const buy = link(text, product.absolute_site_link);
    buy.className = "buy";
    buy.setAttribute("aria-label", `${text}: ${product.name}`);
    item.append(buy);
  }
  return item;
}

document.addEventListener("DOMContentLoaded", () => {
  const shop = document.getElementById("shop");
  fetchProducts()
    .then((products) => {
      if(products.length === 0) {
        shop.replaceChildren(el("p", "", "Nothing in the online shop right now. Come see us at 3824 Telegraph!"));
        return;
      }
      shop.replaceChildren(
        el("div", "cart", link("View cart", CART_URL)),
        el("ul", "products", ...products.map(renderProduct)));
    })
    .catch((error) => {
      console.error(error);
      shop.replaceChildren(el("p", "", link("See what's for sale at our Square store", STORE_URL)));
    });
});
