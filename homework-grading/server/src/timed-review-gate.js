export const timedPageNeedsReview=page=>page?.missing===true||
  page?.unreadable===true&&!(page.templateMaterialOnly===true&&
    Array.isArray(page.questions)&&page.questions.length===0);
