"use server";

import { revalidatePath } from "next/cache";
import { savePhoto } from "@/lib/catalog/photos-server";
import { isUnit } from "@/lib/catalog/units";
import {
  createCategory as createCategory_,
  createProduct as createProduct_,
  deleteProduct as deleteProduct_,
  findProductIdByBarcode,
  getProduct,
  updateProduct as updateProduct_,
  type ProductInput,
} from "@/lib/db/catalog";
import { deletePhoto } from "@/lib/db/photos";
import { isCheckViolation, isDuplicate, isForeignKey, isUuid } from "@/lib/db/pool";
import { getCurrentContext } from "@/lib/stores/context";

export type CatalogFormState = {
  values?: {
    name?: string;
    categoryId?: string;
    unit?: string;
    description?: string;
    barcode?: string;
    brand?: string;
    supplier?: string;
    location?: string;
  };
  error?: string;
  success?: string;
  // Categoría recién creada, para que el formulario de producto la seleccione.
  category?: { id: string; name: string };
  // Aviso no bloqueante (p. ej. el producto se creó pero la foto no se pudo guardar).
  warning?: string;
  fieldErrors?: Partial<
    Record<"name" | "categoryId" | "unit" | "description" | "barcode" | "brand" | "supplier" | "location", string>
  >;
};

const MAX_CATEGORY_NAME = 60;
const MAX_PRODUCT_NAME = 120;
const MAX_DESCRIPTION = 500;
const MAX_BARCODE = 64;
const MAX_BRAND = 80;
const MAX_SUPPLIER = 80;
const MAX_LOCATION = 80;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_STORE = "Primero crea tu tienda desde el inicio.";
const GENERIC = "No pudimos guardar los cambios. Inténtalo de nuevo.";

export async function createCategory(
  _prev: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const name = String(formData.get("name") ?? "").trim();
  const values = { name };

  if (!name) return { values, fieldErrors: { name: "Escribe el nombre de la categoría." } };
  if (name.length > MAX_CATEGORY_NAME) {
    return {
      values,
      fieldErrors: { name: `Usa máximo ${MAX_CATEGORY_NAME} caracteres.` },
    };
  }

  const { membership } = await getCurrentContext();
  if (!membership) return { values, error: NO_STORE };

  let id: string;
  try {
    id = await createCategory_(membership.store.id, name);
  } catch (error) {
    if (isDuplicate(error)) {
      return { values, fieldErrors: { name: "Ya tienes una categoría con ese nombre." } };
    }
    if (isCheckViolation(error)) {
      return { values, fieldErrors: { name: "Escribe un nombre válido." } };
    }
    return { values, error: GENERIC };
  }

  revalidatePath("/categories");
  revalidatePath("/products");
  return { values: { name: "" }, success: `Categoría «${name}» creada.`, category: { id, name } };
}


type ParsedProduct = {
  values: NonNullable<CatalogFormState["values"]>;
  fieldErrors: NonNullable<CatalogFormState["fieldErrors"]>;
  input: ProductInput;
};

function parseProductForm(formData: FormData): ParsedProduct {
  const text = (key: string) => String(formData.get(key) ?? "").trim();
  const name = text("name");
  const categoryId = text("categoryId");
  const unit = String(formData.get("unit") ?? "");
  const description = text("description");
  const barcode = text("barcode");
  const brand = text("brand");
  const supplier = text("supplier");
  const location = text("location");
  const values = { name, categoryId, unit, description, barcode, brand, supplier, location };

  const fieldErrors: ParsedProduct["fieldErrors"] = {};
  if (!name) fieldErrors.name = "Escribe el nombre del producto.";
  else if (name.length > MAX_PRODUCT_NAME) {
    fieldErrors.name = `Usa máximo ${MAX_PRODUCT_NAME} caracteres.`;
  }
  if (description.length > MAX_DESCRIPTION) {
    fieldErrors.description = `Usa máximo ${MAX_DESCRIPTION} caracteres.`;
  }
  if (barcode.length > MAX_BARCODE) fieldErrors.barcode = `Usa máximo ${MAX_BARCODE} caracteres.`;
  if (brand.length > MAX_BRAND) fieldErrors.brand = `Usa máximo ${MAX_BRAND} caracteres.`;
  if (supplier.length > MAX_SUPPLIER) fieldErrors.supplier = `Usa máximo ${MAX_SUPPLIER} caracteres.`;
  if (location.length > MAX_LOCATION) fieldErrors.location = `Usa máximo ${MAX_LOCATION} caracteres.`;
  if (!isUnit(unit)) fieldErrors.unit = "Elige una unidad de medida.";
  if (!categoryId) fieldErrors.categoryId = "Elige una categoría.";
  else if (!UUID_PATTERN.test(categoryId)) {
    fieldErrors.categoryId = "La categoría seleccionada no es válida.";
  }

  return {
    values,
    fieldErrors,
    input: {
      categoryId: categoryId || null,
      name,
      unit,
      description: description || null,
      barcode: barcode || null,
      brand: brand || null,
      supplier: supplier || null,
      location: location || null,
    },
  };
}

// Traduce un error de MariaDB al campo correspondiente del formulario de producto.
function productError(error: unknown, values: ParsedProduct["values"]): CatalogFormState {
  if (isDuplicate(error)) {
    // El mensaje de MariaDB nombra el índice que chocó.
    if (error instanceof Error && error.message.includes("products_store_barcode_key")) {
      return { values, fieldErrors: { barcode: "Ya tienes un producto con ese código de barras." } };
    }
    return { values, fieldErrors: { name: "Ya tienes un producto con ese nombre." } };
  }
  if (isForeignKey(error)) {
    return { values, fieldErrors: { categoryId: "La categoría seleccionada no es válida." } };
  }
  return { values, error: GENERIC };
}

export async function createProduct(
  _prev: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const { values, fieldErrors, input } = parseProductForm(formData);
  if (Object.keys(fieldErrors).length > 0) return { values, fieldErrors };

  const { membership } = await getCurrentContext();
  if (!membership) return { values, error: NO_STORE };

  // La FK compuesta (category_id, store_id) impide usar categorías de otra tienda.
  let createdId: string;
  try {
    createdId = await createProduct_(membership.store.id, input);
  } catch (error) {
    return productError(error, values);
  }

  // Foto opcional: si falla, el producto ya existe y se avisa sin deshacerlo.
  let warning: string | undefined;
  const photo = formData.get("photo");
  if (photo instanceof File && photo.size > 0) {
    const saved = await savePhoto(membership.store.id, createdId, photo);
    if (!saved.ok) {
      warning = `El producto se creó, pero la foto no se guardó: ${saved.error} Puedes agregarla desde su ficha.`;
    }
  }

  revalidatePath("/products");
  return {
    values: { name: "", categoryId: values.categoryId, unit: values.unit, description: "", barcode: "", brand: "", supplier: "", location: "" },
    success: `Producto «${values.name}» creado.`,
    warning,
  };
}

// Búsqueda por código de barras (escáner de Inicio): solo productos de la tienda de la sesión.
export async function findProductByBarcode(code: string): Promise<{ id?: string; error?: string }> {
  const clean = String(code ?? "").trim().slice(0, MAX_BARCODE);
  if (!clean) return { error: "No se leyó ningún código." };

  const { membership } = await getCurrentContext();
  if (!membership) return { error: NO_STORE };

  try {
    const id = await findProductIdByBarcode(membership.store.id, clean);
    return id ? { id } : { error: `No encontramos un producto con el código ${clean}.` };
  } catch {
    return { error: "No pudimos buscar el producto. Inténtalo de nuevo." };
  }
}

export async function updateProduct(
  productId: string,
  _prev: CatalogFormState,
  formData: FormData,
): Promise<CatalogFormState> {
  const { values, fieldErrors, input } = parseProductForm(formData);

  const { membership } = await getCurrentContext();
  if (!membership) return { values, error: NO_STORE };
  const storeId = membership.store.id;
  if (!isUuid(productId)) return { values, error: GENERIC };

  const current = await getProduct(storeId, productId).catch(() => null);
  if (!current) return { values, error: "El producto ya no existe." };

  // Con lotes registrados la unidad no cambia: las cantidades dejarían de tener sentido.
  if (current.lot_count > 0) {
    input.unit = current.unit;
    values.unit = current.unit;
    delete fieldErrors.unit;
  }
  if (Object.keys(fieldErrors).length > 0) return { values, fieldErrors };

  try {
    await updateProduct_(storeId, productId, input);
  } catch (error) {
    return productError(error, values);
  }

  // Foto: una nueva reemplaza a la actual; "removePhoto" la quita. Si falla, los datos ya se
  // guardaron y se avisa sin deshacerlos.
  let warning: string | undefined;
  const photo = formData.get("photo");
  if (photo instanceof File && photo.size > 0) {
    const saved = await savePhoto(storeId, productId, photo);
    if (!saved.ok) warning = `Los cambios se guardaron, pero la foto no: ${saved.error}`;
  } else if (formData.get("removePhoto") === "1") {
    try {
      await deletePhoto(storeId, productId);
    } catch {
      warning = "Los cambios se guardaron, pero no pudimos quitar la foto. Inténtalo desde la ficha.";
    }
  }

  revalidatePath("/products");
  revalidatePath(`/products/${productId}`);
  revalidatePath("/dashboard");
  // La pantalla muestra el aviso y vuelve a la ficha (un redirect del servidor no puede avisar).
  return { values, success: "Cambios guardados.", warning };
}

// Elimina un producto SIN lotes. Con lotes, la base lo impide a propósito para conservar el historial
// de existencias y movimientos. Solo la persona propietaria puede hacerlo.
export async function removeProduct(
  productId: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!isUuid(productId)) return { ok: false, error: "Producto no válido." };
  const { membership } = await getCurrentContext();
  if (!membership) return { ok: false, error: NO_STORE };
  if (membership.role !== "owner") {
    return { ok: false, error: "Solo la persona propietaria puede eliminar productos." };
  }
  const storeId = membership.store.id;

  const product = await getProduct(storeId, productId).catch(() => null);
  if (!product) return { ok: false, error: "El producto ya no existe." };
  const withLots = {
    ok: false as const,
    error: "Este producto tiene lotes registrados, así que no se puede eliminar: se perdería su historial.",
  };
  if (product.lot_count > 0) return withLots;

  try {
    if (!(await deleteProduct_(storeId, productId))) return { ok: false, error: "El producto ya no existe." };
  } catch (error) {
    // Alguien registró un lote justo antes: la clave foránea lo impide.
    if (isForeignKey(error)) return withLots;
    return { ok: false, error: GENERIC };
  }

  revalidatePath("/products");
  revalidatePath("/dashboard");
  revalidatePath("/count");
  return { ok: true, name: product.name };
}
