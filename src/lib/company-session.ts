import { supabase } from "@/integrations/supabase/client";
import { hasCompanyOtpClaims, isCompanyEmail } from "./company-auth";

export async function getCompanyUser() {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user?.email_confirmed_at || !isCompanyEmail(userData.user.email)) return null;
  const { data, error } = await supabase.auth.getClaims();
  if (error || !hasCompanyOtpClaims(data?.claims)) return null;
  return userData.user;
}