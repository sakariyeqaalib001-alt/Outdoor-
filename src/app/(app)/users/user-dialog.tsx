"use client";

import { useActionState, useMemo, useState } from "react";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t } from "@/lib/i18n";
import type { Lookups, UserRow } from "@/server/users/queries";
import { createUser, updateUser } from "@/server/users/actions";
import { PasswordReveal } from "./password-reveal";

/** A radio or tick box shown as a choice box (same look as the other restyled forms, R11). */
const CHOICE =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2.5 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-[[data-state=checked]]:border-brand-highlight/55 has-[[data-state=checked]]:bg-brand-highlight/6";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lookups: Lookups;
  user?: UserRow; // edit when set, create otherwise
};

export function UserDialog({ open, onOpenChange, lookups, user }: Props) {
  const editing = Boolean(user);
  const [state, action, pending] = useActionState(editing ? updateUser : createUser, undefined);
  const [type, setType] = useState<"temporary" | "permanent">(user?.employment_type ?? "temporary");
  const [cityId, setCityId] = useState(user?.city_id ?? lookups.cities[0]?.id ?? "");
  const [name, setName] = useState(user?.full_name ?? "");
  const teams = useMemo(() => lookups.teams.filter((tm) => tm.city_id === cityId && tm.is_active), [lookups.teams, cityId]);
  const [roles, setRoles] = useState<string[]>(user?.roles ?? ["agent"]);
  const branchRole = roles.some((r) => r === "branch_staff" || r === "branch_manager");

  const created = !editing && state?.password;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="normal-case">{t(editing ? "users.editUserTitle" : "users.addUserTitle")}</DialogTitle>
          {editing ? <DialogDescription>{user?.email ?? user?.login_phone_e164}</DialogDescription> : null}
        </DialogHeader>

        {created ? (
          <div className="space-y-4">
            <FormMessage notice={state?.ok ? state.message : undefined} error={state?.error} />
            <PasswordReveal password={state.password!} name={name} />
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>{t("users.close")}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form action={action} className="space-y-4">
            {user ? <input type="hidden" name="userId" value={user.id} /> : null}

            {!editing ? (
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="mb-2 text-xs font-semibold text-muted-foreground">{t("users.employmentType")}</legend>
                {(["temporary", "permanent"] as const).map((value) => (
                  <label key={value} className={CHOICE}>
                    <input
                      type="radio"
                      name="employmentType"
                      value={value}
                      checked={type === value}
                      onChange={() => setType(value)}
                      className="size-4 accent-[#047B95]"
                    />
                    {t(value === "temporary" ? "users.temporaryAgent" : "users.permanentStaff")}
                  </label>
                ))}
              </fieldset>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="fullName">{t("users.fullName")}</Label>
              <Input id="fullName" name="fullName" required value={name} onChange={(e) => setName(e.target.value)} className="h-11 md:h-9" />
            </div>

            {!editing && type === "permanent" ? (
              <div className="space-y-1.5">
                <Label htmlFor="email">{t("users.email")}</Label>
                <Input id="email" name="email" type="email" required autoComplete="off" className="h-11 md:h-9" />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="phone">{t("users.phone")}</Label>
              <Input
                id="phone"
                name="phone"
                inputMode="tel"
                required
                autoComplete="off"
                defaultValue={user?.login_phone_e164 ?? ""}
                className="h-11 md:h-9"
                aria-describedby="phone-hint"
              />
              <p id="phone-hint" className="text-xs text-muted-foreground">
                {t("users.phoneHint")}
                {type === "temporary" ? ` ${t("users.phoneHintAgent")}` : null}
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cityId">{t("users.city")}</Label>
                <NativeSelect id="cityId" name="cityId" value={cityId} onChange={(e) => setCityId(e.target.value)} required>
                  {lookups.cities.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="teamId">{t("users.team")}</Label>
                <NativeSelect id="teamId" name="teamId" defaultValue={user?.team_id ?? ""} key={`team-${cityId}`}>
                  <option value="">{t("users.noTeam")}</option>
                  {teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>{tm.name}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="startDate">{t("users.startDate")}</Label>
                <Input id="startDate" name="startDate" type="date" defaultValue={user?.start_date ?? ""} className="h-11 md:h-9" />
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-muted-foreground">{t("users.roles")}</legend>
              <p className="text-xs text-muted-foreground">{t("users.rolesHint")}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {lookups.roles.map((role) => (
                  <label key={role.key} className={CHOICE}>
                    <Checkbox
                      name="roles"
                      value={role.key}
                      checked={roles.includes(role.key)}
                      onCheckedChange={(on) => setRoles((rs) => (on === true ? [...rs, role.key] : rs.filter((r) => r !== role.key)))}
                    />
                    <span>{role.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {branchRole ? (
              <div className="space-y-1.5">
                <Label htmlFor="branchId">{t("users.branch")}</Label>
                <NativeSelect id="branchId" name="branchId" required defaultValue={user?.branch_id ?? ""} aria-describedby="branch-hint">
                  <option value="">{t("users.chooseBranch")}</option>
                  {lookups.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {`${b.name} · ${lookups.cities.find((c) => c.id === b.city_id)?.name ?? ""}`}
                    </option>
                  ))}
                </NativeSelect>
                <p id="branch-hint" className="text-xs text-muted-foreground">{t("users.branchHint")}</p>
              </div>
            ) : null}

            <FormMessage error={state?.error} notice={state?.ok ? state.message : undefined} />
            {state?.password ? <PasswordReveal password={state.password} name={name} /> : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t("users.cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? t("users.saving") : t(editing ? "users.save" : "users.create")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
