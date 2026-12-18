// The Lovable dev preview injects a `data-tsd-source` attribute into every JSX
// element for click-to-source. React DOM ignores unknown data attributes, but
// react-three-fiber treats a dashed prop as a "pierced" path (`data` -> `tsd-source`)
// and throws `R3F: Cannot set "data-tsd-source"...` because three objects have no
// `data` object, blanking the 3D canvas.
//
// Fix: give three's base classes a lazily-created per-instance `data` object so the
// pierced write lands harmlessly there. No runtime behaviour changes; production
// builds simply never receive the attribute.

import * as THREE from "three";

function patchProto(proto: unknown) {
  if (!proto || typeof proto !== "object") return;
  if (Object.prototype.hasOwnProperty.call(proto, "data")) return;
  try {
    Object.defineProperty(proto, "data", {
      configurable: true,
      get(this: Record<string, unknown>) {
        let bag = this.__devTagData as Record<string, unknown> | undefined;
        if (!bag) {
          bag = {};
          Object.defineProperty(this, "__devTagData", { value: bag, enumerable: false, writable: true });
        }
        return bag;
      },
      set(this: Record<string, unknown>, v: unknown) {
        Object.defineProperty(this, "__devTagData", { value: v, enumerable: false, writable: true });
      },
    });
  } catch {
    /* ignore non-configurable prototypes */
  }
}

// Patch every class three exports (EventDispatcher covers controls/loaders that
// are mounted through <primitive object={...} /> and are not Object3D subclasses).
for (const value of Object.values(THREE as unknown as Record<string, unknown>)) {
  if (typeof value !== "function") continue;
  const proto = (value as { prototype?: unknown }).prototype;
  if (!proto || proto === Function.prototype) continue;
  patchProto(proto);
}

export {};
