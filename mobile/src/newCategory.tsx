import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useApi } from "./api";
import { BRAND, Button, ColorField, Input, Sheet, Txt, toast } from "./ui";

type Category = { id: string; name: string; color: string; icon?: string | null };

/**
 * A new category from a category picker, like the web's AddCategoryModal: a
 * name and a color. The screen gets the saved category, to add to its list
 * and set on the row the picker belongs to.
 */
export function NewCategorySheet({
  visible,
  tripOnly = false,
  onClose,
  onCreated,
}: {
  visible: boolean;
  tripOnly?: boolean;
  onClose: () => void;
  onCreated: (category: Category) => void;
}) {
  const { call } = useApi();
  const [name, setName] = useState("");
  const [color, setColor] = useState(BRAND);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!visible) return;
    setName("");
    setColor(BRAND);
    setError("");
  }, [visible]);
  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!/^#[\da-f]{6}$/i.test(color)) {
      setError("Use a six-digit hex color, such as #5750F1");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const category = await call<Category>("createCategory", trimmed, color, null, tripOnly);
      toast("Category added");
      onClose();
      onCreated(category);
    } catch (e: any) {
      setError(/unique constraint/i.test(e?.message || "") ? `A category called “${trimmed}” already exists.` : e?.message || "Could not add the category");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={tripOnly ? "New trip-only category" : "New category"}
      footer={<Button title="Add category" loading={saving} disabled={saving || !name.trim()} onPress={() => void save()} />}
    >
      <View style={{ gap: 16 }}>
        <Input label="Name" value={name} onChangeText={setName} placeholder="e.g. Groceries" autoFocus onSubmitEditing={() => void save()} />
        <ColorField label="Color" value={color} onChange={setColor} />
        {!!error && (
          <Txt size={13} tone="red">
            {error}
          </Txt>
        )}
      </View>
    </Sheet>
  );
}
