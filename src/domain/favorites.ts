// 5.4 收藏（FR-FAV-001／002）：每個詞條只有一個收藏狀態；可屬於多個自訂分類（多對多）

export interface Favorite {
  lexeme_id: string; // 主鍵
  created_at: string;
}

export interface FavoriteCollection {
  id: string;
  name: string;
  sort_order: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FavoriteMembership {
  collection_id: string;
  lexeme_id: string;
  created_at: string;
}
