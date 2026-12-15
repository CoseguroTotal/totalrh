import { useId, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { mensajeErrorPassword, problemaPassword } from "../../supabase/functions/_shared/registro-rules";

/** Cambia únicamente la contraseña de la sesión actual; no necesita un legajo. */
export default function CambiarClave() {
  const id = useId();
  const [form, setForm] = useState({ current: "", new: "", confirm: "" });
  const [loading, setLoading] = useState(false);
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-5 shadow-sm space-y-4 max-w-md">
      <h3 className="text-sm font-medium flex items-center gap-2"><Lock className="h-4 w-4" />Cambiar Contraseña</h3>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (loading) return;
        if (form.new !== form.confirm) { toast.error("Las contraseñas no coinciden"); return; }
        const debil = problemaPassword(form.new);
        if (debil) { toast.error(debil); return; }
        setLoading(true);
        try {
          const { data: { user }, error: sessionError } = await supabase.auth.getUser();
          if (sessionError || !user) { toast.error("Volvé a iniciar sesión para cambiar tu contraseña."); return; }
          const { error } = await supabase.auth.updateUser({ password: form.new, current_password: form.current });
          if (error) { toast.error(mensajeErrorPassword(error)); return; }
          toast.success("Contraseña actualizada");
          setForm({ current: "", new: "", confirm: "" });
        } catch {
          toast.error("No se pudo cambiar la contraseña. Intentá de nuevo.");
        } finally { setLoading(false); }
      }}>
        <div>
          <Label htmlFor={`${id}-current`} className="text-xs">Contraseña actual</Label>
          <Input id={`${id}-current`} type="password" autoComplete="current-password" required value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
        </div>
        <div>
          <Label htmlFor={`${id}-new`} className="text-xs">Nueva Contraseña</Label>
          <Input id={`${id}-new`} type="password" autoComplete="new-password" minLength={8} required value={form.new} onChange={(e) => setForm({ ...form, new: e.target.value })} />
        </div>
        <div>
          <Label htmlFor={`${id}-confirm`} className="text-xs">Confirmar Contraseña</Label>
          <Input id={`${id}-confirm`} type="password" autoComplete="new-password" minLength={8} required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
        </div>
        <Button type="submit" disabled={loading} size="sm">
          {loading && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Cambiar Contraseña
        </Button>
      </form>
    </div>
  );
}