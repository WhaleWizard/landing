import { headFromGet } from '../_lib/article-page';
import { createBlogListHandler } from '../_lib/blog-list-page';
import type { Env } from '../_lib/types';

export const onRequestGet: PagesFunction<Env> = createBlogListHandler('/blog');
export const onRequestHead: PagesFunction<Env> = headFromGet(onRequestGet);
