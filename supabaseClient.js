import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://prywnumlgyyxidpsjint.supabase.co'
const supabaseAnonKey = 'sb_publishable_jw7FB66aoMmwqBlxqw0o9A_Lg7JgLb1'

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
