'use client';

import { Search, UserPlus } from 'lucide-react';

type UserFilter = 'all' | 'active' | 'pending' | 'attention';

type UserFilterBarProps = {
  blocked: string;
  filter: UserFilter;
  setFilter: (filter: UserFilter) => void;
  search: string;
  setSearch: (search: string) => void;
  counts: Record<UserFilter, number>;
  onAddUser: () => void;
};

export function UserFilterBar({ blocked, filter, setFilter, search, setSearch, counts, onAddUser }: UserFilterBarProps) {
  const tabs = [
    { id: 'all' as const, label: 'All', count: counts.all },
    { id: 'active' as const, label: 'Active', count: counts.active },
    { id: 'pending' as const, label: 'Pending', count: counts.pending },
    { id: 'attention' as const, label: 'Needs attention', count: counts.attention }
  ];

  return (
    <div className="cd-filter">
      <div className="search">
        <Search aria-hidden="true" />
        <input
          type="search" aria-label="Search users"
          placeholder="Search by name or email..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="pills" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            className={filter === tab.id ? 'active' : ''}
            onClick={() => setFilter(tab.id)}
          >
            {tab.label}<span className="count">{tab.count}</span>
          </button>
        ))}
      </div>
      <button className="cd-add-user" type="button" disabled={!!blocked} title={blocked || "Add user"} onClick={onAddUser}>
        <UserPlus aria-hidden="true" /> Add user
      </button>
    </div>
  );
}

export type { UserFilter };
