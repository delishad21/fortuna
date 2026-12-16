import React, { useState } from "react";
import { RefreshControl, Switch, View } from "react-native";
import { useApi, useResource } from "./api";
import {
  BRAND,
  Button,
  Card,
  Choice,
  confirm,
  Empty,
  Form,
  Group,
  Heading,
  IconBubble,
  ListItem,
  notice,
  Screen,
  Section,
  Segmented,
  State,
  styles,
  toast,
  Txt,
} from "./ui";
import { IconPicker } from "./settings";
import { categoryIconKey, categoryIonicon } from "../../frontend/shared/categoryIcons";
import {
  COUNT_IN_SPENDING,
  COUNT_REIMBURSABLE,
  categoryEntryCountText,
  categoryMoveTargets,
  splitCategoriesForSettings,
} from "../../frontend/shared/categorySettings";

const NO_CATEGORY = "__none__";

/** A switch with its label and hint, saved as soon as it's flipped. */
function SwitchRow({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Card>
      <View style={styles.between}>
        <View style={{ flex: 1 }}>
          <Txt>{label}</Txt>
          <Txt muted size={12}>
            {hint}
          </Txt>
        </View>
        <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
      </View>
    </Card>
  );
}

/** Settings › Categories: the main list, the trip-only list, and how reimbursable spending counts. */
export function CategoriesScreen({ navigation }: any) {
  const { call } = useApi();
  const result = useResource("getCategories", { scope: "management" });
  const user = useResource("getCurrentUser");
  const { main, tripOnly } = splitCategoriesForSettings<any>(result.data || []);
  const row = (category: any) => (
    <ListItem
      key={category.id}
      left={<IconBubble solid icon={categoryIonicon(category)} color={category.color} size={32} />}
      title={category.name}
      subtitle={!category.tripOnly && category.countInSpending === false ? COUNT_IN_SPENDING.offTag : undefined}
      value={categoryEntryCountText(category)}
      onPress={() => navigation.navigate("Category", { id: category.id })}
    />
  );
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={result.reload} />}>
      <Heading
        right={<Button title="Add" compact icon="add" onPress={() => navigation.navigate("Category", {})} />}
      />
      <State {...result} />
      {result.data && (
        <>
          {main.length ? (
            <Group>{main.map(row)}</Group>
          ) : (
            <Card>
              <Empty title="No categories yet" action="Add category" onAction={() => navigation.navigate("Category", {})} />
            </Card>
          )}
          <Section title="Trip only" hint="Shown only on trips, next to the categories above.">
            {tripOnly.length ? (
              <Group>{tripOnly.map(row)}</Group>
            ) : (
              <Card>
                <Txt muted>No trip-only categories.</Txt>
              </Card>
            )}
          </Section>
        </>
      )}
      {user.data && (
        <Section title="Spending totals">
          <SwitchRow
            label={COUNT_REIMBURSABLE.label}
            hint={COUNT_REIMBURSABLE.hint}
            value={!!user.data.analyticsCountReimbursable}
            onChange={(v) =>
              void call("updateAnalyticsCountReimbursable", v)
                .then(() => user.reload())
                .catch(notice)
            }
          />
        </Section>
      )}
    </Screen>
  );
}

/** Settings › Categories › one category (or a new one): its look, Count in spending, entries and Delete. */
export function CategoryScreen({ route, navigation }: any) {
  const { id } = route.params || {};
  const { call } = useApi();
  const result = useResource("getCategories", { scope: "management" });
  const categories: any[] = result.data || [];
  const item = id ? categories.find((category) => category.id === id) : null;
  if (id && !item) return <Screen>{result.data ? <Empty title="This category is gone" /> : <State {...result} />}</Screen>;
  return <CategoryEditor key={item?.id || "new"} item={item} categories={categories} navigation={navigation} call={call} reload={result.reload} />;
}

function CategoryEditor({ item, categories, navigation, call, reload }: any) {
  const [tripOnly, setTripOnly] = useState(Boolean(item?.tripOnly));
  const [icon, setIcon] = useState<string | null>(item ? categoryIconKey(item) : null);
  const [color, setColor] = useState<string>(item?.color || BRAND);
  const [moveTo, setMoveTo] = useState("");
  const [counts, setCounts] = useState(item?.countInSpending !== false);
  const move = item ? categoryMoveTargets(categories, item) : null;
  return (
    <Screen>
      <Heading
        title={item ? item.name : "New category"}
        subtitle={item ? `${item.tripOnly ? "Trip only · " : ""}${categoryEntryCountText(item)}` : undefined}
      />
      <Card>
        <Form
          initial={{ name: item?.name || "", color: item?.color || "#5750F1" }}
          fields={[
            { key: "name", label: "Name", required: true },
            { key: "color", label: "Color", type: "color", required: true },
          ]}
          onChange={(v) => setColor(v.color)}
          onSave={async (v) => {
            if (!/^#[\da-f]{6}$/i.test(v.color)) throw new Error("Use a six-digit hex color, such as #5750F1");
            if (item) {
              await call("updateCategory", item.id, v.name, v.color, icon);
              toast("Category saved");
              await reload();
            } else {
              const created = await call("createCategory", v.name, v.color, icon, tripOnly);
              toast("Category added");
              navigation.replace("Category", { id: created.id });
            }
          }}
        >
          {!item && (
            <Segmented
              values={["regular", "trips"]}
              labels={{ regular: "Regular", trips: "Trip only" }}
              value={tripOnly ? "trips" : "regular"}
              onChange={(value) => setTripOnly(value === "trips")}
            />
          )}
          <IconPicker value={icon} color={color} onChange={setIcon} />
        </Form>
      </Card>
      {item && !item.tripOnly && (
        <SwitchRow
          label={COUNT_IN_SPENDING.label}
          hint={COUNT_IN_SPENDING.hint}
          value={counts}
          onChange={(v) => {
            setCounts(v);
            void call("setCategoryCountInSpending", item.id, v)
              .then(() => reload())
              .catch((error: any) => {
                setCounts(!v);
                notice(error);
              });
          }}
        />
      )}
      {item && move && (
        <Section title="Delete">
          {move.needsChoice && (
            <Card>
              <Choice
                label={`Move its ${categoryEntryCountText(item)} to`}
                value={moveTo}
                onChange={setMoveTo}
                placeholder="Choose a category"
                options={[
                  ...move.targets.map((category: any) => ({
                    value: category.id,
                    label: category.tripOnly ? `${category.name} · Trip only` : category.name,
                    color: category.color,
                    icon: category.icon ?? null,
                  })),
                  ...(move.allowNone ? [{ value: NO_CATEGORY, label: "Leave them without a category" }] : []),
                ]}
              />
            </Card>
          )}
          <Button
            disabled={move.needsChoice && !moveTo}
            title={move.needsChoice && moveTo && moveTo !== NO_CATEGORY ? "Move and delete" : "Delete category"}
            danger
            secondary
            icon="trash-outline"
            onPress={() =>
              confirm(
                `Delete ${item.name}?`,
                move.needsChoice
                  ? moveTo === NO_CATEGORY
                    ? "Its entries are left without a category."
                    : "Its entries move to the category you chose."
                  : "Nothing uses it.",
                async () => {
                  await call("deleteCategory", item.id, ...(moveTo && moveTo !== NO_CATEGORY ? [moveTo] : []));
                  toast("Category deleted");
                  navigation.goBack();
                },
                "Delete",
              )
            }
          />
        </Section>
      )}
    </Screen>
  );
}
