import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';

export default function IssoUserManagement() {
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);

  const fetchAll = async () => {
    setLoading(true);
    const [{ data: uData }, { data: rData }, { data: dData }] = await Promise.all([
      supabase
        .from('users')
        .select('*, roles(role_name), departments(department_code)')
        .order('created_at', { ascending: false }),
      supabase.from('roles').select('*').order('role_id'),
      supabase.from('departments').select('*').order('department_code'),
    ]);

    setUsers(uData || []);
    setRoles(rData || []);
    setDepartments(dData || []);
    setLoading(false);
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const updateUserField = async (userId, patch) => {
    const { error } = await supabase.from('users').update(patch).eq('user_id', userId);
    if (error) {
      alert(error.message);
    } else {
      fetchAll();
    }
  };

  const filtered = users.filter(
    (u) =>
      `${u.first_name} ${u.last_name}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (u.email || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (u.dwcc_id_number || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">ISSO User & Lifecycle Management</h1>
          <p className="text-sm text-slate-600">
            Manage DWCC roles, department assignments, RFID card UIDs, and manual Alumni/Dropped Out status transitions[cite: 2].
          </p>
        </div>
        <input
          type="text"
          placeholder="Search name, email, or DWCC ID..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="px-3 py-2 border rounded-lg text-sm w-64 bg-white"
        />
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 border-b text-xs uppercase text-slate-600">
            <tr>
              <th className="p-4">User & DWCC ID</th>
              <th className="p-4">Role</th>
              <th className="p-4">Department</th>
              <th className="p-4">RFID Tag UID</th>
              <th className="p-4">Account Status</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading ? (
              <tr><td colSpan="5" className="p-4 text-center">Loading users...</td></tr>
            ) : (
              filtered.map((u) => (
                <tr key={u.user_id}>
                  <td className="p-4">
                    <p className="font-medium text-slate-900">
                      {u.first_name} {u.last_name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {u.email} • <span className="font-mono">{u.dwcc_id_number}</span>
                    </p>
                  </td>

                  <td className="p-4">
                    <select
                      value={u.role_id}
                      onChange={(e) =>
                        updateUserField(u.user_id, { role_id: Number(e.target.value) })
                      }
                      className="px-2 py-1 border rounded text-xs bg-white"
                    >
                      {roles.map((r) => (
                        <option key={r.role_id} value={r.role_id}>
                          {r.role_name}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="p-4">
                    <select
                      value={u.department_id || ''}
                      onChange={(e) =>
                        updateUserField(u.user_id, {
                          department_id: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="px-2 py-1 border rounded text-xs bg-white"
                    >
                      <option value="">— None —</option>
                      {departments.map((d) => (
                        <option key={d.department_id} value={d.department_id}>
                          {d.department_code}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="p-4">
                    <input
                      type="text"
                      defaultValue={u.rfid_tag_uid || ''}
                      placeholder="Enter UID & blur"
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val !== (u.rfid_tag_uid || '')) {
                          updateUserField(u.user_id, { rfid_tag_uid: val || null });
                        }
                      }}
                      className="px-2 py-1 border rounded text-xs font-mono w-32"
                    />
                  </td>

                  <td className="p-4">
                    <select
                      value={u.account_status}
                      onChange={(e) =>
                        updateUserField(u.user_id, { account_status: e.target.value })
                      }
                      className={`px-2 py-1 border rounded text-xs font-medium ${
                        u.account_status === 'Active'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      <option value="Active">Active</option>
                      <option value="Alumni">Alumni (Read-Only)</option>
                      <option value="Dropped Out">Dropped Out (Read-Only)</option>
                      <option value="Deactivated">Deactivated</option>
                    </select>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}