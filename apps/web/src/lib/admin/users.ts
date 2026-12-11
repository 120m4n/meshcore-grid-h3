import { listUsers, resetUserPassword, setUserRole } from '../api.ts';
import { formatDateTimeBogota } from '../datetime.ts';
import { showToast } from '../toast.ts';

export function initUsers() {
  const tbody = document.querySelector('#users-table tbody')!;
  const status = document.getElementById('users-status')!;

  async function load() {
    tbody.replaceChildren();
    try {
      const users = await listUsers();
      status.textContent = users.length ? '' : 'No hay usuarios.';
      for (const u of users) {
        const tr = document.createElement('tr');
        for (const t of [u.email, u.display_name, u.role === 'admin' ? 'Admin' : 'Usuario', String(u.reports), formatDateTimeBogota(u.created_at)]) {
          const td = document.createElement('td'); td.textContent = t; tr.append(td);
        }
        const td = document.createElement('td');
        if (u.mine) {
          td.textContent = 'Eres tú';
        } else {
          const b = document.createElement('button');
          const to = u.role === 'admin' ? 'user' : 'admin';
          b.className = `${to === 'admin' ? 'btn-secondary' : 'btn-danger'} btn-sm`;
          b.textContent = to === 'admin' ? 'Promover a admin' : 'Quitar admin';
          b.addEventListener('click', async () => {
            const q = to === 'admin' ? `¿Dar rol de ADMIN a ${u.email}?` : `¿Quitar el rol de admin a ${u.email}?`;
            if (!window.confirm(q)) return;
            try {
              await setUserRole(u.id, to);
              showToast(`${u.email} ahora es ${to === 'admin' ? 'admin' : 'usuario'}. Debe volver a iniciar sesión para que se aplique.`);
              load();
            } catch (err: any) {
              showToast(err.message || 'No se pudo cambiar el rol.', 'error');
            }
          });
          const r = document.createElement('button');
          r.className = 'btn-secondary btn-sm';
          r.textContent = 'Resetear contraseña';
          r.addEventListener('click', async () => {
            if (!window.confirm(`¿Generar una contraseña nueva para ${u.email}? La anterior deja de funcionar.`)) return;
            try {
              const { password } = await resetUserPassword(u.id);
              const out = document.createElement('div');
              out.append('Nueva contraseña (solo se muestra ahora): ');
              const code = document.createElement('code');
              code.textContent = password; code.style.userSelect = 'all';
              out.append(code);
              r.replaceWith(out);
            } catch (err: any) {
              showToast(err.message || 'No se pudo resetear la contraseña.', 'error');
            }
          });
          td.append(b, ' ', r);
        }
        tr.append(td); tbody.append(tr);
      }
    } catch (err: any) {
      status.textContent = `Error: ${err.message}`;
      showToast(err.message, 'error');
    }
  }
  load();
}
