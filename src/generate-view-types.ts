import { fill } from "@deterministic-code/generators-common/fill";
import type { GenerateContext } from "@deterministic-code/generators-common/generate-context";
import { content, type GenerateEntry } from "@deterministic-code/generators-common/generate-entry";
import {
  dictionaryEntryFields,
  dictionaryOfField,
  viewTypesOf,
} from "@deterministic-code/generators-common/spec-types";
import {
  classParent,
  declaredFields,
  isTaggedUnion,
  isUnionLike,
  withClassParents,
} from "./common/view-shape.ts";
import {
  DeterministicParser,
  TYPES_YAML,
  typeHasTag,
  type IDeterministic,
  type Type,
  type TypeField,
} from "./specification-parser.ts";
import {
  collectionDefaultExpr,
  convertSpecType,
  csLanguageDefault,
  nativeDefaultExpr,
} from "./deterministic-type-converter.ts";
import { Emit } from "./emit.ts";
import { typeTmpl } from "./resources/view-types.ts";

class Generator extends Emit {
  from(deterministic: IDeterministic): GenerateEntry[] {
    const typesByName = new Map(
      deterministic.expandedTypes.map((t) => [t.name, t]),
    );
    const views = withClassParents(
      viewTypesOf(deterministic),
      "view",
      typesByName,
    );
    const bases = new Set(
      views
        .map((view) => classParent(view, "view", typesByName)?.name)
        .filter((name): name is string => name !== undefined),
    );
    return views.map((view) => this.view(view, typesByName, bases));
  }

  private csPart(field: TypeField, typesByName: Map<string, Type>): string {
    if (field.kind === "primitive") return convertSpecType(field.base);
    const nested = typesByName.get(field.base);
    return nested !== undefined && typeHasTag(nested, "view_type")
      ? this.casing.entityName(field.base)
      : this.imports.datasourceQual(field.base);
  }

  private csTypeFor(field: TypeField, typesByName: Map<string, Type>): string {
    const dict = dictionaryOfField(field, typesByName);
    const entry = dict === undefined ? undefined : dictionaryEntryFields(dict);
    let base: string;
    if (entry !== undefined) {
      base = `Dictionary<${this.csPart(entry.key, typesByName)}, ${this.csPart(entry.value, typesByName)}>`;
    } else {
      base = this.csPart(field, typesByName);
      if (field.isArray) base = `List<${base}>`;
    }
    return field.isNullable ? `${base}?` : base;
  }

  private extendsType(parent: { name: string; lane: "view" | "datasource" }): string {
    return parent.lane === "view"
      ? this.casing.entityName(parent.name)
      : this.imports.datasourceQual(parent.name);
  }

  private view(
    view: Type,
    typesByName: Map<string, Type>,
    bases: Set<string>,
  ): GenerateEntry {
    const className = this.casing.entityName(view.name);
    const isUnion = isUnionLike(view);
    const tagged = isTaggedUnion(view);
    const parent = classParent(view, "view", typesByName);
    const fields = declaredFields(view, "view", typesByName).map((f) => {
      const csType = this.csTypeFor(f, typesByName);
      const initializer =
        collectionDefaultExpr(f) ??
        (f.kind === "primitive"
          ? nativeDefaultExpr(f.type, f)
          : undefined) ??
        csLanguageDefault(csType);
      return {
        ident: this.casing.convertFields(f.name),
        csType,
        hasInitializer: initializer !== undefined,
        initializer: initializer ?? "",
      };
    });
    const needsList = fields.some(
      (f) => f.csType.startsWith("List<") || f.csType.startsWith("Dictionary<"),
    );
    return content(
      this.imports.view(view.name),
      fill(typeTmpl, {
        schemaVersion: this.settings.schemaVersion,
        needsList,
        simpleDoc: this.settings.simpleDoc,
        descriptionDoc: this.settings.descriptionDoc,
        className,
        datasourceType: view.inherits ?? "standard",
        target: isUnion ? "UnionView" : "ShapedView",
        fieldCount: String(fields.length),
        hasExtends: parent !== undefined,
        extendsType: parent === undefined ? "" : this.extendsType(parent),
        typeKeyword:
          parent !== undefined || bases.has(view.name) ? "class" : "record class",
        taggedUnion: tagged,
        unionCases: (view.union ?? [])
          .map((name) => this.casing.entityName(name))
          .join(", "),
        fields,
      }),
    );
  }
}

export const generate = async (
  ctx: GenerateContext,
): Promise<GenerateEntry[]> => {
  await ctx.reader.read(TYPES_YAML);
  return new Generator(ctx.settings).from(
    await DeterministicParser(ctx.reader).parse(ctx.settings),
  );
};
