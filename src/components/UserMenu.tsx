import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Building2, LogOut, Newspaper, UserCircle } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { useUserRole } from "@/hooks/useUserRole";
import { useOrganizacion } from "@/hooks/useOrganizacion";
import { usePerfiles, useSessionUserId } from "@/hooks/useMuro";
import { UserAvatar, nombreCompleto } from "@/components/muro/MuroComponents";
import { ROLE_LABELS } from "@/components/navigation";

export default function UserMenu() {
  const navigate = useNavigate();
  const { data: userId } = useSessionUserId();
  const { data: role } = useUserRole();
  const { data: perfiles } = usePerfiles(userId ? [userId] : []);
  const perfil = userId ? perfiles?.get(userId) : null;
  const org = useOrganizacion();

  const cambiarOrganizacion = (id: string) => {
    org.cambiar(id).catch((e: unknown) => {
      toast.error(e instanceof Error && e.message ? e.message : "No se pudo cambiar de organización");
    });
  };

  const salir = async () => {
    await supabase.auth.signOut();
    navigate("/login");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Menú de usuario">
        <UserAvatar perfil={perfil} size="sm" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="text-sm font-medium truncate">{nombreCompleto(perfil)}</p>
          <p className="text-xs text-muted-foreground">{role ? ROLE_LABELS[role] ?? role : ""}{perfil?.puesto ? ` · ${perfil.puesto}` : ""}</p>
          {org.varias && org.actual && <p className="text-xs text-muted-foreground truncate">{org.actual.nombre}</p>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {/* Sólo para quien trabaja en más de una organización (p. ej. un contador externo o el soporte) */}
        {org.varias && (
          <>
            <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
              <Building2 className="h-3.5 w-3.5" />Organización
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={org.actual?.id ?? ""} onValueChange={cambiarOrganizacion}>
              {org.lista.map((o) => (
                <DropdownMenuRadioItem key={o.id} value={o.id} disabled={org.cambiando}>
                  <span className="truncate">{o.nombre}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {role !== "registro_asistencia" && (
          <>
            <DropdownMenuItem onClick={() => navigate("/muro")}><Newspaper className="h-4 w-4 mr-2" />Muro</DropdownMenuItem>
            {role !== "contador" && (
              <DropdownMenuItem onClick={() => navigate("/autogestion?tab=datos")}><UserCircle className="h-4 w-4 mr-2" />Mi perfil</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onClick={salir} className="text-destructive focus:text-destructive">
          <LogOut className="h-4 w-4 mr-2" />Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
