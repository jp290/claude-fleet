// THE BRANCH A REFUSED START MADE counts only in the folder it was made in and under the name it was made for (checker 3b, D4): after a
// folder change the window would otherwise skip POST /api/branches and open a session on another repo's branch of that name. Pure, and in
// a module of its own: start-tuer.ts loads the client and with it the DOM shell, which a test of the window's model must not need.
export interface Gemacht { readonly repo: string; readonly name: string; readonly branch: string }
export const gemachterBranch = (g: Gemacht | null, repo: string, name: string): string | undefined =>
  g && g.repo === repo && g.name === name ? g.branch : undefined;
