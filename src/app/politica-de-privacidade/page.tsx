import React from 'react';

export default function PoliticaDePrivacidade() {
  return (
    <div className="min-h-screen bg-[#050505] text-white p-8 md:p-16">
      <div className="max-w-3xl mx-auto space-y-6">
        <h1 className="text-3xl font-bold text-brand-emerald mb-8">Política de Privacidade</h1>
        
        <p className="text-gray-300">
          A Creator Lab valoriza a sua privacidade. Esta política descreve como coletamos, usamos e protegemos as suas informações pessoais.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">1. Coleta de Dados</h2>
        <p className="text-gray-400 text-sm">
          Coletamos informações essenciais para o funcionamento da sua conta, como nome, e-mail e dados necessários para o processamento de pagamentos através dos nossos parceiros oficiais (Stripe).
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">2. Uso das Informações</h2>
        <p className="text-gray-400 text-sm">
          Utilizamos seus dados para fornecer, manter e melhorar nossos serviços. Informações de perfis analisados por você no Diagnóstico são processadas com segurança e não são expostas publicamente.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">3. Segurança</h2>
        <p className="text-gray-400 text-sm">
          Implementamos medidas de segurança técnicas e organizacionais para proteger suas informações contra acesso, alteração, divulgação ou destruição não autorizada. Todas as senhas e pagamentos são devidamente criptografados.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">4. Cookies e medição</h2>
        <p className="text-gray-400 text-sm">
          Com a sua autorização, usamos o Pixel e a API de Conversões da Meta, o Google Analytics e o Google Tag Manager para saber de onde vêm as visitas e medir os nossos anúncios. O e-mail só é enviado à Meta de forma codificada. Se você recusar no aviso de cookies, essas ferramentas não são carregadas. Cookies essenciais, como o que mantém o seu teste aberto neste aparelho, funcionam sempre.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">5. Inteligência artificial</h2>
        <p className="text-gray-400 text-sm">
          Os textos e as imagens que você envia às ferramentas de criação são processados por provedores de inteligência artificial contratados por nós, apenas para gerar o resultado que você pediu. Esses provedores podem estar fora do Brasil. Não envie imagens de outras pessoas sem autorização.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">6. Teste grátis</h2>
        <p className="text-gray-400 text-sm">
          No teste grátis, coletamos nome, e-mail, WhatsApp (se você informar), as respostas do formulário e a ideia ou imagem enviada. Usamos esses dados para liberar um teste por pessoa e entender quem se interessa pela Creator Lab. Para evitar repetições, conferimos se o e-mail já tem conta e guardamos um código gerado a partir da rede e do navegador. Se você pedir a exclusão, fica só um registro sem nome de que o teste já foi usado. As imagens enviadas e geradas no teste são apagadas depois de 7 dias, exceto a cópia que vai para a sua conta se você assinar. Só enviamos novidades por e-mail a quem marcou essa opção.
        </p>

        <h2 className="text-xl font-semibold mt-6 text-white">7. Seus direitos</h2>
        <p className="text-gray-400 text-sm">
          Você pode pedir acesso, correção ou exclusão dos seus dados, e retirar uma autorização, pelo e-mail contato@luisera.com.br.
        </p>

        <div className="mt-12 pt-8 border-t border-white/10 text-center">
          <a href="/" className="text-brand-mint hover:underline text-sm">Voltar para a página inicial</a>
        </div>
      </div>
    </div>
  );
}
