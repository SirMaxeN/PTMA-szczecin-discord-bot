export function messageForm(payload, files) {
  const form = new FormData();
  form.append('payload_json', JSON.stringify(payload));
  files.forEach(({ data, contentType, name }, index) => {
    form.append(`files[${index}]`, new Blob([data], { type: contentType }), name);
  });
  return form;
}
